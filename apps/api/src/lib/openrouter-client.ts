const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'
const DEFAULT_IMAGE_MODEL = 'google/gemini-3.1-flash-image-preview'
const DEFAULT_TEXT_MODEL = 'google/gemini-3-pro-image-preview'

const getApiKey = (): string => {
  const key = process.env.OPENROUTER_API_KEY?.trim()
  if (!key) {
    throw new Error('OPENROUTER_API_KEY is not set')
  }
  return key
}

const getTextModel = (): string => process.env.OPENROUTER_MODEL?.trim() || DEFAULT_TEXT_MODEL

const getImageModel = (): string =>
  process.env.OPENROUTER_IMAGE_MODEL?.trim() || DEFAULT_IMAGE_MODEL

const cleanJsonResponse = (content: string): string => {
  let cleaned = content.trim()
  if (cleaned.startsWith('```json')) {
    cleaned = cleaned.slice(7)
  }
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.slice(3)
  }
  if (cleaned.endsWith('```')) {
    cleaned = cleaned.slice(0, -3)
  }
  return cleaned.trim()
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export const callLlmText = async (
  systemPrompt: string,
  userPrompt: string,
  options?: {
    model?: string
    temperature?: number
    maxTokens?: number
    responseFormat?: 'json' | 'text'
  }
): Promise<unknown> => {
  const model = options?.model ?? getTextModel()
  const temperature = options?.temperature ?? 0.3
  const maxTokens = options?.maxTokens ?? 8192
  const responseFormat = options?.responseFormat ?? 'json'

  const headers = {
    Authorization: `Bearer ${getApiKey()}`,
    'Content-Type': 'application/json'
  }
  const payload = {
    model,
    temperature,
    max_tokens: maxTokens,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ]
  }

  let lastError: Error | null = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const resp = await fetch(OPENROUTER_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(120_000)
      })

      if (resp.status === 429 || resp.status >= 500) {
        const wait = 2 ** attempt * 1000
        await sleep(wait)
        continue
      }

      if (!resp.ok) {
        throw new Error(`OpenRouter HTTP ${resp.status}: ${await resp.text()}`)
      }

      const data = (await resp.json()) as {
        choices: { message: { content: string } }[]
        usage?: { prompt_tokens?: number; completion_tokens?: number }
      }
      const content = data.choices[0].message.content

      if (responseFormat === 'json') {
        return JSON.parse(cleanJsonResponse(content))
      }
      return content
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      const wait = 2 ** attempt * 1000
      await sleep(wait)
    }
  }

  throw new Error(`LLM text call failed after 3 attempts: ${lastError?.message}`)
}

export const callLlmImage = async (
  prompt: string,
  options?: { model?: string }
): Promise<Buffer> => {
  const model = options?.model ?? getImageModel()

  const headers = {
    Authorization: `Bearer ${getApiKey()}`,
    'Content-Type': 'application/json'
  }
  const payload = {
    model,
    modalities: ['image', 'text'],
    messages: [{ role: 'user', content: prompt }]
  }

  let lastError: Error | null = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const resp = await fetch(OPENROUTER_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(180_000)
      })

      if (resp.status === 429 || resp.status >= 500) {
        const wait = 2 ** (attempt + 1) * 1000
        await sleep(wait)
        continue
      }

      if (!resp.ok) {
        throw new Error(`OpenRouter HTTP ${resp.status}: ${await resp.text()}`)
      }

      const data = (await resp.json()) as {
        choices?: {
          message: {
            content: string | null
            images?: { type: string; image_url: { url: string } }[]
          }
        }[]
      }

      const message = data.choices?.[0]?.message
      if (!message) {
        throw new Error('LLM returned no message in response')
      }

      // OpenRouter returns images in message.images[] as data URLs
      if (message.images && message.images.length > 0) {
        const imageUrl = message.images[0].image_url?.url
        if (imageUrl?.includes('base64,')) {
          const b64Data = imageUrl.split('base64,')[1]
          return Buffer.from(b64Data, 'base64')
        }
      }

      const content = message.content

      if (!content) {
        throw new Error('LLM returned empty response (no image generated)')
      }

      // Extract base64 image from markdown image tag or data URL
      if (content.includes('base64,')) {
        const b64Data = content.includes('![')
          ? content.split('base64,')[1].split(')')[0]
          : content.split('base64,')[1].split(/[\s"')\]]/)[0]
        if (b64Data) {
          return Buffer.from(b64Data, 'base64')
        }
      }

      // Try URL download
      if (content.startsWith('http')) {
        const imgResp = await fetch(content, { signal: AbortSignal.timeout(60_000) })
        if (!imgResp.ok) {
          throw new Error(`Image download failed: ${imgResp.status}`)
        }
        return Buffer.from(await imgResp.arrayBuffer())
      }

      throw new Error(`Could not extract image from response (length=${content.length})`)
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      const wait = 2 ** (attempt + 1) * 1000
      await sleep(wait)
    }
  }

  throw new Error(`LLM image call failed after 3 attempts: ${lastError?.message}`)
}
