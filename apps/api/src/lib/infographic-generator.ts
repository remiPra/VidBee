import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type {
  DownloadRuntimeSettings,
  InfographicJobProgress,
  InfographicJobStatus
} from '@vidbee/downloader-core'
import { downloaderCore, transcriptStore } from './downloader'
import { callLlmImage, callLlmText } from './openrouter-client'
import { findVttFiles, parseVttFile } from './vtt-parser'

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

interface InfographicJob {
  id: string
  status: InfographicJobStatus
  progress: InfographicJobProgress
  imagePath?: string
  error?: string
}

interface InfographicSummary {
  title: string
  subtitle: string
  key_takeaways: string[]
  key_figures: { value: string; context: string }[]
  conclusion: string
}

const jobs = new Map<string, InfographicJob>()

type ProgressCallback = (jobId: string, job: InfographicJob) => void
let onProgressCallback: ProgressCallback | null = null

export const setInfographicProgressCallback = (cb: ProgressCallback): void => {
  onProgressCallback = cb
}

const updateJob = (job: InfographicJob): void => {
  jobs.set(job.id, job)
  onProgressCallback?.(job.id, job)
}

export const getInfographicJob = (jobId: string): InfographicJob | undefined => jobs.get(jobId)

const SUMMARY_SYSTEM_PROMPT = `Tu es un expert en communication visuelle. Tu extrais les points clés d'un transcript vidéo pour créer une infographie.

MISSION : Analyser le transcript et extraire les éléments essentiels pour une infographie.

RÈGLES :
1. Extraire un titre accrocheur et un sous-titre explicatif
2. Identifier 5 à 8 points clés (takeaways) — les idées les plus importantes
3. Extraire les chiffres clés avec leur contexte
4. Rédiger une conclusion percutante en 1-2 phrases
5. Corriger les noms propres et termes techniques déformés par le speech-to-text
6. Tout le texte doit être en français

RENVOIE au format JSON strict :
{
  "title": "Titre accrocheur",
  "subtitle": "Sous-titre explicatif",
  "key_takeaways": ["Point clé 1", "Point clé 2", "..."],
  "key_figures": [{"value": "42%", "context": "Explication du chiffre"}],
  "conclusion": "Conclusion percutante"
}`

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

const buildInfographicPrompt = (summary: InfographicSummary): string => {
  const takeaways = summary.key_takeaways.map((t, i) => `${i + 1}. ${t}`).join('\n')

  const figures = summary.key_figures.map((f) => `- "${f.value}" — ${f.context}`).join('\n')

  return `Create a modern infographic image with the following content. ALL TEXT MUST BE IN FRENCH.

FORMAT: Vertical (1080x1920 pixels)

LAYOUT:
- Bold title at the very top: "${summary.title}"
- Subtitle below: "${summary.subtitle}"
- Key statistics displayed as large, bold numbers with context:
${figures}
- Main takeaways as bullet points with simple icons:
${takeaways}
- Conclusion at the bottom: "${summary.conclusion}"

STYLE:
- Dark background (#1A1A2E or similar deep dark blue/purple)
- Vibrant accent colors: electric blue (#00D4FF), bright green (#00E676), warm orange (#FF6D00), vivid purple (#AA00FF)
- Clean, modern, professional design
- Large bold sans-serif typography for numbers and headings
- Clean sans-serif body text
- Simple geometric icons next to each bullet point
- Subtle gradient overlays and glowing accents
- Clear visual hierarchy with generous spacing
- All text must be PERFECTLY READABLE and CORRECTLY SPELLED
- All text must be in FRENCH`
}

export const startInfographicGeneration = async (
  url: string,
  title?: string,
  transcript?: string,
  settings?: DownloadRuntimeSettings
): Promise<string> => {
  const jobId = randomUUID()
  const job: InfographicJob = {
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
  job: InfographicJob,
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

    // Step 2: Summarize transcript into key points
    job.status = 'summarizing'
    const chunks = chunkText(rawText)
    job.progress = {
      step: 'summarizing',
      current: 0,
      total: 1,
      message: 'Extracting key points…'
    }
    updateJob(job)

    // If multiple chunks, concatenate a condensed version for summarization
    const textForSummary =
      chunks.length > 1
        ? chunks.map((c, i) => `[Part ${i + 1}/${chunks.length}]\n${c}`).join('\n\n')
        : rawText

    const titleContext = title ? `\nTitre de la vidéo : "${title}"\n` : ''

    await sleep(1000)
    const summary = (await callLlmText(
      SUMMARY_SYSTEM_PROMPT,
      `${titleContext}\nVoici le transcript à analyser :\n\n${textForSummary}`,
      { temperature: 0.3, maxTokens: 4096 }
    )) as InfographicSummary

    // Use provided title if available
    if (title && !summary.title) {
      summary.title = title
    }

    job.progress = {
      step: 'summarizing',
      current: 1,
      total: 1,
      message: 'Key points extracted'
    }
    updateJob(job)

    // Step 3: Generate infographic image
    job.status = 'generating_image'
    job.progress = {
      step: 'generating_image',
      current: 0,
      total: 1,
      message: 'Generating infographic image…'
    }
    updateJob(job)

    const prompt = buildInfographicPrompt(summary)
    await sleep(1000)
    const imageBytes = await callLlmImage(prompt)

    // Save output
    const outputDir = path.resolve(process.cwd(), '.vidbee', 'infographics', job.id)
    await mkdir(outputDir, { recursive: true })
    const outputPath = path.join(outputDir, 'infographic.png')
    await writeFile(outputPath, imageBytes)

    // Save summary data too
    await writeFile(path.join(outputDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf-8')

    job.status = 'completed'
    job.imagePath = outputPath
    job.progress = {
      step: 'completed',
      current: 1,
      total: 1,
      message: 'Infographic generated successfully'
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
