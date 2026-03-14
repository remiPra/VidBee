import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type {
  DownloadRuntimeSettings,
  MarkdownJobProgress,
  MarkdownJobStatus
} from '@vidbee/downloader-core'
import { downloaderCore, transcriptStore } from './downloader'
import { callLlmText } from './openrouter-client'
import { findVttFiles, parseVttFile } from './vtt-parser'

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

interface MarkdownJob {
  id: string
  status: MarkdownJobStatus
  progress: MarkdownJobProgress
  markdownPath?: string
  markdownContent?: string
  error?: string
}

const jobs = new Map<string, MarkdownJob>()

type ProgressCallback = (jobId: string, job: MarkdownJob) => void
let onProgressCallback: ProgressCallback | null = null

export const setMarkdownProgressCallback = (cb: ProgressCallback): void => {
  onProgressCallback = cb
}

const updateJob = (job: MarkdownJob): void => {
  jobs.set(job.id, job)
  onProgressCallback?.(job.id, job)
}

export const getMarkdownJob = (jobId: string): MarkdownJob | undefined => jobs.get(jobId)

const SYSTEM_PROMPT = `You are a professional editor and Markdown formatter. You transform video transcripts into clean, well-structured Markdown documents.

RULES:
1. ZERO INFORMATION LOSS. Every fact, figure, name, concept, anecdote, and quote from the transcript MUST appear in the output.
2. Correct spelling errors and names mangled by speech-to-text. Deduce the correct name from context. Examples: "keyboots" → "kibbutz", "esbola" → "Hezbollah".
3. Verify any code commands or technical terms mentioned are valid and correctly spelled.
4. Structure the content into proper Markdown with:
   - A clear title (# heading)
   - A table of contents at the top with links to sections
   - Logical sections with ## and ### headings
   - Bullet points and numbered lists where appropriate
   - Code blocks for any code snippets or commands
   - Bold and italic for emphasis where it helps readability
5. Fix grammar while keeping the original meaning intact.
6. Remove verbal tics ("um", "uh", "you know", "like", "so yeah") and restructure spoken sentences into clean written prose.
7. Keep ALL information — do not summarize or omit anything.
8. Return ONLY the Markdown content, no JSON wrapping, no code fences around the entire output.`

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

const deduplicateSections = (markdownParts: string[]): string => {
  if (markdownParts.length <= 1) {
    return markdownParts.join('\n\n')
  }

  const seenHeadings = new Set<string>()
  const uniqueParts: string[] = []

  for (const part of markdownParts) {
    const lines = part.split('\n')
    const filteredLines: string[] = []
    let skipSection = false

    for (const line of lines) {
      const headingMatch = line.match(/^#{1,3}\s+(.+)$/)
      if (headingMatch) {
        const heading = headingMatch[1].trim().toLowerCase()
        if (seenHeadings.has(heading)) {
          skipSection = true
          continue
        }
        seenHeadings.add(heading)
        skipSection = false
      }

      if (!skipSection) {
        filteredLines.push(line)
      }
    }

    uniqueParts.push(filteredLines.join('\n'))
  }

  return uniqueParts.join('\n\n')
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

export const startMarkdownGeneration = async (
  url: string,
  title?: string,
  transcript?: string,
  settings?: DownloadRuntimeSettings
): Promise<string> => {
  const jobId = randomUUID()
  const job: MarkdownJob = {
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
  job: MarkdownJob,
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

    // Step 2: Generate Markdown from transcript
    job.status = 'generating'
    const chunks = chunkText(rawText)
    const totalChunks = chunks.length
    job.progress = {
      step: 'generating',
      current: 0,
      total: totalChunks,
      message: 'Generating Markdown…'
    }
    updateJob(job)

    const markdownParts: string[] = []

    for (let i = 0; i < chunks.length; i++) {
      job.progress = {
        step: 'generating',
        current: i + 1,
        total: totalChunks,
        message: `Processing chunk ${i + 1}/${totalChunks}…`
      }
      updateJob(job)

      await sleep(1000)
      const titleContext = title ? `\nDocument title: "${title}"\n` : ''
      const chunkContext =
        totalChunks > 1
          ? `\nThis is chunk ${i + 1} of ${totalChunks}. Continue structuring from where the previous chunk left off.\n`
          : ''

      const result = (await callLlmText(
        SYSTEM_PROMPT,
        `${titleContext}${chunkContext}\nHere is the transcript to process:\n\n${chunks[i]}`,
        { temperature: 0.3, maxTokens: 8192, responseFormat: 'text' }
      )) as string

      markdownParts.push(result)
    }

    // Deduplicate and concatenate
    const finalMarkdown = deduplicateSections(markdownParts)

    // Save output
    const outputDir = path.resolve(process.cwd(), '.vidbee', 'markdown', job.id)
    await mkdir(outputDir, { recursive: true })
    const outputPath = path.join(outputDir, 'output.md')
    await writeFile(outputPath, finalMarkdown, 'utf-8')

    job.status = 'completed'
    job.markdownPath = outputPath
    job.markdownContent = finalMarkdown
    job.progress = {
      step: 'completed',
      current: totalChunks,
      total: totalChunks,
      message: 'Markdown generated successfully'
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
