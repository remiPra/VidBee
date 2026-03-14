import path from 'node:path'
import type { DownloadTask } from '@vidbee/downloader-core'
import { DownloaderCore } from '@vidbee/downloader-core'
import { HistoryStore } from './history-store'
import { TranscriptStore } from './transcript-store'
import { findVttFiles, parseVttFile } from './vtt-parser'

const defaultDownloadDir =
  process.env.VIDBEE_DOWNLOAD_DIR?.trim() || process.env.DOWNLOAD_DIR?.trim() || undefined

const maxConcurrentValue = process.env.VIDBEE_MAX_CONCURRENT?.trim()
const parsedMaxConcurrent = maxConcurrentValue ? Number(maxConcurrentValue) : Number.NaN
const maxConcurrent =
  Number.isFinite(parsedMaxConcurrent) && parsedMaxConcurrent > 0 ? parsedMaxConcurrent : undefined

const configuredHistoryStorePath = process.env.VIDBEE_HISTORY_STORE_PATH?.trim()
const historyStorePath = configuredHistoryStorePath
  ? configuredHistoryStorePath
  : defaultDownloadDir
    ? path.join(defaultDownloadDir, '.vidbee', 'vidbee.db')
    : path.join(process.cwd(), '.vidbee', 'vidbee.db')

export const historyStore = new HistoryStore(historyStorePath)

const transcriptStorePath = defaultDownloadDir ?? path.join(process.cwd(), '.vidbee')
export const transcriptStore = new TranscriptStore(transcriptStorePath)

export const downloaderCore = new DownloaderCore({
  downloadDir: defaultDownloadDir,
  maxConcurrent
})

const terminalStatuses = new Set<DownloadTask['status']>(['completed', 'error', 'cancelled'])

downloaderCore.on('task-updated', (task: DownloadTask) => {
  if (!terminalStatuses.has(task.status)) {
    return
  }

  historyStore.save(task)

  if (task.type === 'transcript' && task.status === 'completed') {
    const dir = task.downloadPath ?? defaultDownloadDir ?? process.cwd()
    const startedAt = task.startedAt ?? Date.now()
    void indexTranscript(task, dir, startedAt)
  }
})

async function indexTranscript(task: DownloadTask, dir: string, startedAt: number): Promise<void> {
  const vttFiles = await findVttFiles(dir, startedAt)
  if (vttFiles.length === 0) {
    return
  }

  const langTexts: { lang: string; text: string }[] = []
  for (const { filePath, lang } of vttFiles) {
    const text = await parseVttFile(filePath)
    if (text) {
      langTexts.push({ lang, text })
    }
  }

  if (langTexts.length === 0) {
    return
  }

  // Prefer French, then English, then first available
  const preferred =
    langTexts.find((l) => l.lang === 'fr') ?? langTexts.find((l) => l.lang === 'en') ?? langTexts[0]

  await transcriptStore.add({
    id: task.id,
    url: task.url,
    title: task.title ?? task.url,
    channel: task.channel ?? task.uploader,
    addedAt: new Date().toISOString(),
    languages: langTexts.map((l) => l.lang),
    transcript: preferred.text
  })
}
