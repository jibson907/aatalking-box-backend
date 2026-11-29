// Backup answer models (owner request 2026-11-19): Groq and OpenRouter through their OpenAI-compatible chat API.
// They only step in when the main model (Gemini) is slow or fails (modelRouter.js). Every backup gets the SAME
// system instruction and evidence as the main model, and its answer goes through the same response guard.
// Keys are passed in from the environment; they are sent only in the Authorization header, never logged.

export class ModelError extends Error {
  constructor(message, { status = 0, code = 'AI_UNAVAILABLE', timedOut = false, empty = false } = {}) {
    super(message)
    this.status = status
    this.code = code
    this.timedOut = timedOut
    this.empty = empty
  }
}

const PROVIDERS = {
  groq: { url: 'https://api.groq.com/openai/v1/chat/completions', name: 'Groq' },
  openrouter: { url: 'https://openrouter.ai/api/v1/chat/completions', name: 'OpenRouter' },
}

/** "groq:qwen/qwen3.8-27b" → { provider: 'groq', model: 'qwen/qwen3.8-27b' } (OpenRouter ids may contain ':free'). */
export function parseModelSpec(spec) {
  const s = String(spec ?? '').trim()
  const i = s.indexOf(':')
  if (i < 1) return null
  const provider = s.slice(0, i)
  const model = s.slice(i + 1)
  return PROVIDERS[provider] && model ? { provider, model } : null
}

/** Gemini-style contents ({ role: 'user'|'model', parts }) → OpenAI-style messages. */
export function toMessages(systemInstruction, contents) {
  const messages = systemInstruction ? [{ role: 'system', content: systemInstruction }] : []
  for (const c of contents ?? []) {
    messages.push({ role: c.role === 'model' ? 'assistant' : 'user', content: (c.parts ?? []).map((p) => p.text ?? '').join('') })
  }
  return messages
}

// Some models write citations as 【S1】 or 【S1†source】; the guard expects [S1].
export const normaliseCitations = (text) => String(text ?? '').replace(/【\s*(S\d+)[^】]*】/g, '[$1]')

/** Reads an OpenAI-style server-sent-event stream and calls onText with the text so far. */
async function readStream(body, onText) {
  const decoder = new TextDecoder()
  let buffer = ''
  let text = ''
  let finishReason = null
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true })
    let nl
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') continue
      let event
      try {
        event = JSON.parse(data)
      } catch {
        continue
      }
      if (event.error) throw new ModelError(`stream error: ${event.error.code ?? ''}`.trim(), { status: Number(event.error.code) || 502 })
      const choice = event.choices?.[0]
      if (choice?.finish_reason) finishReason = choice.finish_reason
      const delta = choice?.delta?.content
      if (delta) {
        text += delta
        onText?.(normaliseCitations(text))
      }
    }
  }
  return { text: normaliseCitations(text), finishReason: finishReason ?? 'stop' }
}

/**
 * One backup model. `stream()` sends the request and streams the reply (onText gets the text so far);
 * `complete()` is the same without streaming callbacks, used for the classifier and translations.
 */
export function createBackupModel({ id, spec, apiKey, maxTokens = 200, temperature = 0.2, siteUrl = null, dataCollection = 'allow', fetchImpl = fetch }) {
  const parsed = parseModelSpec(spec)
  if (!parsed) throw new Error(`invalid backup model "${spec}" (expected provider:model)`)
  const { provider, model } = parsed

  async function stream({ systemInstruction, contents, signal, onText, json = false, maxOutputTokens = maxTokens, temperature: t = temperature }) {
    const body = { model, stream: true, max_tokens: maxOutputTokens, temperature: t, messages: toMessages(systemInstruction, contents) }
    // Reasoning models: keep their thinking short and out of the answer (it would use up the 200 tokens).
    if (/gpt-oss/.test(model)) Object.assign(body, provider === 'groq' ? { reasoning_effort: 'low', include_reasoning: false } : { reasoning: { effort: 'low', exclude: true } })
    else if (/qwen3/.test(model) && provider === 'groq') body.reasoning_effort = 'none'
    if (json) body.response_format = { type: 'json_object' }
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` }
    if (provider === 'openrouter') {
      if (siteUrl) headers['HTTP-Referer'] = siteUrl
      headers['X-Title'] = 'AA Talking Box'
      body.provider = { data_collection: dataCollection }
    }
    let res
    try {
      res = await fetchImpl(PROVIDERS[provider].url, { method: 'POST', headers, body: JSON.stringify(body), signal })
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) throw new ModelError('cancelled', { code: 'CANCELLED' })
      throw new ModelError(`${provider} request failed`, { timedOut: err?.name === 'TimeoutError' })
    }
    if (!res.ok) {
      await res.body?.cancel?.().catch?.(() => {})
      throw new ModelError(`${provider} HTTP ${res.status}`, { status: res.status })
    }
    let out
    try {
      out = await readStream(res.body, onText)
    } catch (err) {
      if (err instanceof ModelError) throw err
      if (err?.name === 'AbortError' || signal?.aborted) throw new ModelError('cancelled', { code: 'CANCELLED' })
      throw new ModelError(`${provider} stream failed`)
    }
    if (!out.text.trim()) throw new ModelError(`${provider} returned an empty answer`, { empty: true })
    return { ...out, model: `${provider}:${model}` }
  }

  return {
    id,
    provider,
    model,
    label: `${id} (${PROVIDERS[provider].name} ${model})`,
    stream,
    complete: (args) => stream({ ...args, onText: null }),
  }
}

/** The configured backups, in order; a backup without its provider's key is left out (and reported). */
export function backupModelsFromEnv(env, { fetchImpl = fetch, logger = null } = {}) {
  const keys = { groq: env.GROQ_API_KEY, openrouter: env.OPENROUTER_API_KEY }
  const out = []
  ;[env.BACKUP_1_MODEL, env.BACKUP_2_MODEL, env.BACKUP_3_MODEL, env.BACKUP_4_MODEL].forEach((spec, i) => {
    if (!spec) return
    const parsed = parseModelSpec(spec)
    if (!parsed) return logger?.warn({ backup: i + 1 }, 'backup model setting is invalid; skipped')
    if (!keys[parsed.provider]) return logger?.warn({ backup: i + 1, provider: parsed.provider }, 'backup model has no API key; skipped')
    out.push(createBackupModel({
      id: `backup${i + 1}`, spec, apiKey: keys[parsed.provider], maxTokens: env.BACKUP_MAX_TOKENS, temperature: env.GEMINI_TEMPERATURE,
      siteUrl: env.FRONTEND_URL?.[0] ?? null, dataCollection: env.OPENROUTER_DATA_COLLECTION, fetchImpl,
    }))
  })
  return out
}
