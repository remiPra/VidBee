import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type {
  BookJobProgress,
  BookJobStatus,
  DownloadRuntimeSettings
} from '@vidbee/downloader-core'
import { downloaderCore, transcriptStore } from './downloader'
import { callLlmImage, callLlmText } from './openrouter-client'
import { findVttFiles, parseVttFile } from './vtt-parser'

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

interface BookJob {
  id: string
  status: BookJobStatus
  progress: BookJobProgress
  pdfPath?: string
  error?: string
}

interface ConceptPage {
  page_number: string
  title: string
  main_text: string
  key_figure?: { value: string; context: string } | null
  key_points: string[]
  quote?: string | null
  callout_box?: string | null
  icon_suggestions: string[]
  source_text_excerpt: string
}

interface StructuredBook {
  book_title: string
  book_subtitle: string
  total_concepts_found: number
  pages: ConceptPage[]
}

const jobs = new Map<string, BookJob>()

type ProgressCallback = (jobId: string, job: BookJob) => void
let onProgressCallback: ProgressCallback | null = null

export const setBookProgressCallback = (cb: ProgressCallback): void => {
  onProgressCallback = cb
}

const updateJob = (job: BookJob): void => {
  jobs.set(job.id, job)
  onProgressCallback?.(job.id, job)
}

export const getBookJob = (jobId: string): BookJob | undefined => jobs.get(jobId)

// --- Agent 1: VTT parsing (reuses existing vtt-parser) ---

// --- Agent 2: Structurer (LLM text) ---

const SYSTEM_PROMPT_PASS1 = `Tu es un éditeur de livres pédagogiques illustrés. Tu transformes des transcripts vidéo en fiches-concepts pour un livre.

MISSION : Découper le transcript suivant en fiches-concepts. Chaque fiche deviendra une page illustrée du livre.

RÈGLES ABSOLUES :
1. ZÉRO PERTE D'INFORMATION. Chaque fait, chiffre, nom, concept, anecdote, citation du transcript DOIT se retrouver dans au moins une fiche.
2. 1 concept = 1 fiche = 1 future page. Ne pas entasser plusieurs concepts sur une fiche.
3. Corriger les noms propres et termes techniques déformés par le speech-to-text. Tu déduis le vrai nom grâce au contexte. Exemples typiques : "keyboots" → "kibbutz", "esbola" → "Hezbollah", "dô de fer" → "Dôme de fer".
4. Reformuler l'oral en écrit propre et pédagogique : supprimer les tics ("voilà", "et bien", "vous savez", "bon"), restructurer les phrases décousues, mais GARDER 100% de l'information.
5. Le texte principal de chaque fiche fait ~80-120 mots. Si un concept nécessite plus, découper en 2 fiches.
6. Extraire les chiffres clés, citations marquantes, et points à retenir.
7. Suggérer 2-3 icônes pertinentes pour chaque fiche (description simple).

RENVOIE au format JSON strict :
{
  "book_title": "Titre du livre",
  "book_subtitle": "Sous-titre explicatif",
  "total_concepts_found": 35,
  "pages": [
    {
      "page_number": "01",
      "title": "Titre accrocheur du concept",
      "main_text": "Texte reformulé, ~80-120 mots",
      "key_figure": {"value": "10 secondes", "context": "Explication du chiffre"},
      "key_points": ["point 1", "point 2", "point 3"],
      "quote": "« Citation si pertinente »",
      "callout_box": "Encadré à retenir, 1-2 phrases",
      "icon_suggestions": ["icône 1", "icône 2"],
      "source_text_excerpt": "Extrait du texte brut d'origine pour vérification"
    }
  ]
}`

const SYSTEM_PROMPT_PASS2 = `Tu es un vérificateur qualité éditorial. Ta mission est de t'assurer que RIEN n'a été oublié.

Je te donne :
1. Le TEXTE BRUT ORIGINAL d'un transcript
2. La LISTE DES CONCEPTS déjà extraits (titres et résumés)

Ta mission : comparer les deux et identifier TOUT ce qui est dans le texte brut mais qui n'apparaît dans AUCUN concept extrait.

RENVOIE au format JSON :
{
  "verification_status": "COMPLET" ou "INCOMPLET",
  "missing_count": 3,
  "missing_items": [
    {
      "info": "Description de l'info manquante",
      "source_excerpt": "Extrait du texte brut",
      "suggested_title": "Titre suggéré pour une nouvelle fiche"
    }
  ]
}

Si RIEN ne manque, renvoie :
{
  "verification_status": "COMPLET",
  "missing_count": 0,
  "missing_items": []
}

Sois EXTRÊMEMENT minutieux. Chaque fait, même mineur, doit être couvert.`

const chunkText = (text: string, chunkSize = 3000, overlap = 300): string[] => {
  const words = text.split(/\s+/)
  if (words.length <= chunkSize) {
    return [text]
  }

  const chunks: string[] = []
  let start = 0

  while (start < words.length) {
    const end = Math.min(start + chunkSize, words.length)
    let chunk = words.slice(start, end).join(' ')

    // Try to cut at end of sentence
    const lastPeriod = Math.max(
      chunk.lastIndexOf('. '),
      chunk.lastIndexOf('? '),
      chunk.lastIndexOf('! ')
    )
    if (lastPeriod > chunk.length * 0.7) {
      chunk = chunk.slice(0, lastPeriod + 1)
    }

    chunks.push(chunk)
    const actualEnd = start + chunk.split(/\s+/).length
    start = actualEnd - overlap
    if (start >= words.length) {
      break
    }
  }

  return chunks
}

const deduplicatePages = (pages: ConceptPage[]): ConceptPage[] => {
  const seen: string[] = []
  const unique: ConceptPage[] = []

  for (const page of pages) {
    const excerpt = page.source_text_excerpt ?? ''
    const excerptWords = new Set(excerpt.toLowerCase().split(/\s+/))
    let isDup = false

    for (const prev of seen) {
      const prevWords = new Set(prev.toLowerCase().split(/\s+/))
      if (excerptWords.size === 0 || prevWords.size === 0) {
        continue
      }
      const intersection = [...excerptWords].filter((w) => prevWords.has(w))
      if (intersection.length / Math.max(excerptWords.size, 1) > 0.6) {
        isDup = true
        break
      }
    }

    if (!isDup) {
      unique.push(page)
      if (excerpt) {
        seen.push(excerpt)
      }
    }
  }

  return unique
}

const renumberPages = (pages: ConceptPage[]): ConceptPage[] =>
  pages.map((page, i) => ({ ...page, page_number: String(i + 1).padStart(2, '0') }))

const buildConceptsSummary = (pages: ConceptPage[]): string =>
  pages.map((p) => `Page ${p.page_number}: ${p.title} — ${p.main_text.slice(0, 100)}…`).join('\n')

// --- Agent 3: Image generation ---

const buildPagePrompt = (page: ConceptPage, bookTitle: string): string => {
  const figureSection = page.key_figure?.value
    ? `- KEY FIGURE: Display "${page.key_figure.value}" as a large golden number centered, with context below: "${page.key_figure.context ?? ''}"`
    : ''

  const icons =
    page.icon_suggestions.length > 0 ? page.icon_suggestions.join(' | ') : 'book | lightbulb | star'

  const points = page.key_points.join(' / ')

  const callout = page.callout_box
    ? `- CALLOUT BOX: Bordered box with slightly darker beige background: "${page.callout_box}"`
    : ''

  const quote = page.quote
    ? `- QUOTE: Large decorative French quotation marks with: ${page.quote}`
    : ''

  return `Create a full book page illustration in an elegant editorial style.

PAGE LAYOUT:
- Portrait format, cream/beige background (#F5F0E8)
- Thin decorative golden floral borders at top and bottom
- Header: "${bookTitle}" in small spaced capitals, centered
- Large golden number "${page.page_number}" on the left, title "${page.title}" in elegant italic serif next to it
- Main text paragraph in classic serif font, dark gray
${figureSection}
- Row of minimalist golden line-art icons with labels: ${icons}
${callout}
${quote}
- Footer with subtle page number

CONTENT:
- Course name: "${bookTitle}"
- Page number: ${page.page_number}
- Title: "${page.title}"
- Main text: "${page.main_text}"
- Key points: ${points}

STYLE:
- Elegant, refined, editorial book design
- Colors: cream background (#F5F0E8), golden accents (#B8963E), dark gray text (#2C2C2C)
- Typography: serif italic for titles, classic serif for body, large bold serif for key figures
- Icons: thin golden line art, minimalist, elegant
- Overall feeling: premium, professional, like a luxury editorial book
- TEXT MUST BE PERFECTLY READABLE AND CORRECTLY SPELLED
- All text must be in French`
}

// --- Main pipeline ---

const getTranscriptText = async (
  url: string,
  settings?: DownloadRuntimeSettings
): Promise<string> => {
  // Check if we already have this transcript stored
  const stored = await transcriptStore.list()
  const existing = stored.find((t) => t.url === url)
  if (existing?.transcript) {
    return existing.transcript
  }

  // Download transcript via yt-dlp
  const task = await downloaderCore.createDownload({
    url,
    type: 'transcript',
    settings
  })

  // Wait for transcript download to complete
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error('Transcript download timed out'))
    }, 120_000)

    const handler = async (updatedTask: {
      id: string
      status: string
      downloadPath?: string
      startedAt?: number
      error?: string
    }) => {
      if (updatedTask.id !== task.id) {
        return
      }

      if (updatedTask.status === 'completed') {
        clearTimeout(timeout)
        downloaderCore.off('task-updated', handler)

        const dir = updatedTask.downloadPath ?? process.cwd()
        const startedAt = updatedTask.startedAt ?? Date.now()
        const vttFiles = await findVttFiles(dir, startedAt)

        for (const { filePath } of vttFiles) {
          const text = await parseVttFile(filePath)
          if (text) {
            resolve(text)
            return
          }
        }
        reject(new Error('No VTT files found after transcript download'))
      }

      if (updatedTask.status === 'error' || updatedTask.status === 'cancelled') {
        clearTimeout(timeout)
        downloaderCore.off('task-updated', handler)
        reject(new Error(updatedTask.error ?? 'Transcript download failed'))
      }
    }

    downloaderCore.on('task-updated', handler)
  })
}

export const startBookGeneration = async (
  url: string,
  title?: string,
  transcript?: string,
  settings?: DownloadRuntimeSettings
): Promise<string> => {
  const jobId = randomUUID()
  const job: BookJob = {
    id: jobId,
    status: 'pending',
    progress: { step: 'init', current: 0, total: 0, message: 'Starting…' }
  }
  updateJob(job)

  // Run pipeline in background
  void runPipeline(job, url, title, transcript, settings)

  return jobId
}

const runPipeline = async (
  job: BookJob,
  url: string,
  title: string | undefined,
  transcript: string | undefined,
  settings: DownloadRuntimeSettings | undefined
): Promise<void> => {
  try {
    // Step 1: Get transcript text
    let rawText = transcript ?? ''
    if (!rawText) {
      job.status = 'downloading_transcript'
      job.progress = {
        step: 'transcript',
        current: 0,
        total: 1,
        message: 'Downloading transcript…'
      }
      updateJob(job)

      rawText = await getTranscriptText(url, settings)
    }

    // Step 2: Structure into concept cards (Pass 1)
    job.status = 'structuring'
    const chunks = chunkText(rawText)
    const totalChunks = chunks.length
    job.progress = {
      step: 'structuring',
      current: 0,
      total: totalChunks,
      message: 'Structuring transcript…'
    }
    updateJob(job)

    let allPages: ConceptPage[] = []
    let bookTitle = title ?? ''
    let bookSubtitle = ''

    for (let i = 0; i < chunks.length; i++) {
      job.progress = {
        step: 'structuring',
        current: i + 1,
        total: totalChunks,
        message: `Analyzing chunk ${i + 1}/${totalChunks}…`
      }
      updateJob(job)

      await sleep(1000)
      const result = (await callLlmText(
        SYSTEM_PROMPT_PASS1,
        `Voici le transcript à traiter :\n\n${chunks[i]}`,
        { temperature: 0.3, maxTokens: 8192 }
      )) as StructuredBook

      if (!bookTitle && result.book_title) {
        bookTitle = result.book_title
        bookSubtitle = result.book_subtitle ?? ''
      }
      allPages.push(...(result.pages ?? []))
    }

    allPages = renumberPages(deduplicatePages(allPages))

    // Step 2b: Verification (Pass 2)
    job.status = 'verifying'
    job.progress = {
      step: 'verifying',
      current: 0,
      total: totalChunks,
      message: 'Verifying completeness…'
    }
    updateJob(job)

    const conceptsSummary = buildConceptsSummary(allPages)
    for (let iteration = 0; iteration < 2; iteration++) {
      const allMissing: { info: string; source_excerpt: string; suggested_title: string }[] = []

      for (let i = 0; i < chunks.length; i++) {
        job.progress = {
          step: 'verifying',
          current: i + 1,
          total: chunks.length,
          message: `Verifying chunk ${i + 1}/${chunks.length} (pass ${iteration + 1})…`
        }
        updateJob(job)

        await sleep(1000)
        const verif = (await callLlmText(
          SYSTEM_PROMPT_PASS2,
          `TEXTE BRUT ORIGINAL :\n${chunks[i]}\n\nLISTE DES CONCEPTS DÉJÀ EXTRAITS :\n${conceptsSummary}`,
          { temperature: 0.2, maxTokens: 4096 }
        )) as {
          verification_status: string
          missing_items: { info: string; source_excerpt: string; suggested_title: string }[]
        }

        if (verif.missing_items?.length > 0) {
          allMissing.push(...verif.missing_items)
        }
      }

      if (allMissing.length === 0) {
        break
      }

      // Generate missing concept cards
      const missingText = allMissing
        .map((item) => `- ${item.info} (source: ${item.source_excerpt ?? 'N/A'})`)
        .join('\n')

      await sleep(1000)
      const newResult = (await callLlmText(
        SYSTEM_PROMPT_PASS1,
        `Voici des éléments qui ont été oubliés. Génère une fiche-concept pour chacun :\n\n${missingText}`,
        { temperature: 0.3, maxTokens: 8192 }
      )) as StructuredBook

      allPages.push(...(newResult.pages ?? []))
      allPages = renumberPages(deduplicatePages(allPages))
    }

    // Step 3: Generate page images
    job.status = 'generating_images'
    const totalPages = allPages.length

    const outputDir = path.resolve(process.cwd(), '.vidbee', 'books', job.id)
    const pagesDir = path.join(outputDir, 'pages')
    await mkdir(pagesDir, { recursive: true })

    // Save structured data
    await writeFile(
      path.join(outputDir, 'fiches.json'),
      JSON.stringify(
        { book_title: bookTitle, book_subtitle: bookSubtitle, pages: allPages },
        null,
        2
      ),
      'utf-8'
    )

    for (let i = 0; i < allPages.length; i++) {
      const page = allPages[i]
      job.progress = {
        step: 'generating_images',
        current: i + 1,
        total: totalPages,
        message: `Generating page ${i + 1}/${totalPages}: "${page.title}"…`
      }
      updateJob(job)

      const prompt = buildPagePrompt(page, bookTitle)
      try {
        const imageBytes = await callLlmImage(prompt)
        await writeFile(path.join(pagesDir, `page_${page.page_number}.png`), imageBytes)
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        job.progress.message = `Page ${i + 1} failed: ${msg}, continuing…`
        updateJob(job)
      }

      if (i < allPages.length - 1) {
        await sleep(2000)
      }
    }

    // Step 4: Assemble PDF
    job.status = 'assembling'
    job.progress = { step: 'assembling', current: 0, total: 1, message: 'Assembling PDF…' }
    updateJob(job)

    // Use sharp or simple PDF assembly — for now we save the pages dir path
    // and let the user download via the files endpoint
    const pdfPath = pagesDir
    job.status = 'completed'
    job.pdfPath = pdfPath
    job.progress = {
      step: 'completed',
      current: totalPages,
      total: totalPages,
      message: `Book generated: ${totalPages} pages`
    }
    updateJob(job)
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    job.status = 'error'
    job.error = msg
    job.progress.message = `Error: ${msg}`
    updateJob(job)
  }
}
