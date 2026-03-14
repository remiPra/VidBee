import fs from 'node:fs/promises'
import path from 'node:path'

export interface TranscriptEntry {
  id: string
  url: string
  title: string
  channel?: string
  addedAt: string
  languages: string[]
  transcript: string
}

interface TranscriptDb {
  version: 1
  videos: TranscriptEntry[]
}

export class TranscriptStore {
  private readonly dbPath: string

  constructor(downloadDir: string) {
    this.dbPath = path.join(downloadDir, '.vidbee', 'transcripts-db.json')
  }

  private async read(): Promise<TranscriptDb> {
    try {
      const raw = await fs.readFile(this.dbPath, 'utf-8')
      return JSON.parse(raw) as TranscriptDb
    } catch {
      return { version: 1, videos: [] }
    }
  }

  private async write(db: TranscriptDb): Promise<void> {
    await fs.mkdir(path.dirname(this.dbPath), { recursive: true })
    await fs.writeFile(this.dbPath, JSON.stringify(db, null, 2), 'utf-8')
  }

  async add(entry: TranscriptEntry): Promise<void> {
    const db = await this.read()
    const existing = db.videos.findIndex((v) => v.url === entry.url)
    if (existing >= 0) {
      db.videos[existing] = entry
    } else {
      db.videos.push(entry)
    }
    await this.write(db)
  }

  async list(): Promise<TranscriptEntry[]> {
    const db = await this.read()
    return db.videos
  }

  get path(): string {
    return this.dbPath
  }
}
