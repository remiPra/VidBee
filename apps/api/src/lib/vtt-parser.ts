import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * Parse a .vtt file and return clean plain text (no timestamps, no cue IDs).
 */
export const parseVttFile = async (filePath: string): Promise<string> => {
  const raw = await fs.readFile(filePath, 'utf-8')
  const lines = raw.split(/\r?\n/)
  const textLines: string[] = []

  for (const line of lines) {
    // Skip WEBVTT header
    if (line.startsWith('WEBVTT') || line.startsWith('NOTE')) {
      continue
    }
    // Skip timestamp lines (e.g. "00:00:01.000 --> 00:00:04.000")
    if (/^\d{2}:\d{2}[\d:.]* -->/.test(line)) {
      continue
    }
    // Skip cue numeric identifiers
    if (/^\d+$/.test(line.trim())) {
      continue
    }
    const trimmed = line.trim()
    if (trimmed) {
      // Strip HTML tags like <c>, <00:00:01.000>
      const clean = trimmed.replace(/<[^>]+>/g, '')
      if (clean) {
        textLines.push(clean)
      }
    }
  }

  // Deduplicate consecutive identical lines (yt-dlp auto-subs repeat lines)
  const deduped: string[] = []
  for (const line of textLines) {
    if (deduped.at(-1) !== line) {
      deduped.push(line)
    }
  }

  return deduped.join(' ').replace(/\s+/g, ' ').trim()
}

/**
 * Find all .vtt files in a directory that were modified after a given timestamp.
 */
export const findVttFiles = async (
  dir: string,
  afterMs: number
): Promise<{ filePath: string; lang: string }[]> => {
  let entries: string[]
  try {
    entries = await fs.readdir(dir)
  } catch {
    return []
  }

  const results: { filePath: string; lang: string }[] = []

  for (const entry of entries) {
    if (!entry.endsWith('.vtt')) {
      continue
    }
    const filePath = path.join(dir, entry)
    try {
      const stat = await fs.stat(filePath)
      if (stat.mtimeMs >= afterMs - 5000) {
        // Extract language code from filename like "Title via VidBee.fr.vtt"
        const parts = entry.replace('.vtt', '').split('.')
        const lang = parts.at(-1) ?? 'unknown'
        results.push({ filePath, lang })
      }
    } catch {
      // ignore unreadable files
    }
  }

  return results
}
