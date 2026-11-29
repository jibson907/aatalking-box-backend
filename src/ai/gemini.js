// Minimal Gemini REST client (generateContent). Plain fetch instead of the SDK: one less dependency, and the
// SDK version first tried hung on this machine. The API key travels in a header, never in the URL or logs.

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models'

export class GeminiError extends Error {
  constructor(message, { status = 0, code = 'AI_UNAVAILABLE', timedOut = false } = {}) {
    super(message)
    this.status = status
    this.code = code
    this.timedOut = timedOut
  }
}

/** Client options from the parsed configuration (shared by the server and the scripts). */
export const geminiOptions = (env) => ({
  apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL, guardModel: env.GEMINI_GUARD_MODEL, fallbackModel: env.GEMINI_FALLBACK_MODEL || null,
  timeoutMs: env.GEMINI_TIMEOUT_MS, maxOutputTokens: env.GEMINI_MAX_OUTPUT_TOKENS, temperature: env.GEMINI_TEMPERATURE,
  thinkingLevel: env.GEMINI_THINKING_LEVEL, translateModel: env.GEMINI_TRANSLATE_MODEL || null, embedModel: env.GEMINI_EMBED_MODEL, embedDimensions: env.GEMINI_EMBED_DIMENSIONS,
  safetyThreshold: env.GEMINI_SAFETY_THRESHOLD,
})

/**
 * When the main model cannot answer, the fallback model is tried with the same rules (its answer goes through the
 * same checks): quota used up (429), a server error (500/503), or no reply within GEMINI_TIMEOUT_MS. Measured on
 * 2026-11-17: the main model took 21–28 s on the free tier while the fallback answered in about 2 s.
 */
export const useFallback = (err) => err?.status === 429 || err?.status >= 500 || err?.timedOut === true

const RETRYABLE = new Set([429, 500, 503])
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

export function createGemini({ apiKey, model, guardModel, fallbackModel = null, timeoutMs = 20000, maxOutputTokens = 1024, temperature = 0.2, thinkingLevel = 'low', embedModel = 'gemini-embedding-2', embedDimensions = 768, translateModel = null, safetyThreshold = 'BLOCK_LOW_AND_ABOVE', fetchImpl = fetch }) {
  if (!apiKey) throw new GeminiError('GEMINI_API_KEY is not set', { code: 'AI_NOT_CONFIGURED' })

  /** One retry for rate limits and overloads (waits Retry-After, at most 3 s), then gives up. */
  async function generate(args, attempt = 1) {
    try {
      return await generateOnce(args)
    } catch (err) {
      if (attempt < 2 && RETRYABLE.has(err.status)) {
        await wait(Math.min(err.retryAfterMs ?? 1500, 3000))
        return generate(args, attempt + 1)
      }
      throw err
    }
  }

  const requestBody = ({ contents, systemInstruction, generationConfig, tools }) =>
    JSON.stringify({
      contents,
      ...(systemInstruction ? { systemInstruction: { parts: [{ text: systemInstruction }] } } : {}),
      generationConfig,
      ...(tools ? { tools } : {}),
      // Hate speech, harassment, dangerous content: the model's own filters always stay on (GEMINI_SAFETY_THRESHOLD).
      safetySettings: ['HARM_CATEGORY_HARASSMENT', 'HARM_CATEGORY_HATE_SPEECH', 'HARM_CATEGORY_DANGEROUS_CONTENT', 'HARM_CATEGORY_SEXUALLY_EXPLICIT'].map(
        (category) => ({ category, threshold: safetyThreshold }),
      ),
    })
  // The caller's signal (the model router cancels a request that lost the race) plus the usual timeout.
  const withTimeout = (signal) => (signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs))
  const requestFailed = (err, signal) =>
    signal?.aborted
      ? new GeminiError('Gemini request cancelled', { code: 'CANCELLED' })
      : new GeminiError(err?.name === 'TimeoutError' ? 'Gemini timed out' : 'Gemini request failed', { code: 'AI_UNAVAILABLE', timedOut: err?.name === 'TimeoutError' })

  async function generateOnce({ model: m, contents, systemInstruction, generationConfig, tools, signal }) {
    let res
    try {
      res = await fetchImpl(`${BASE}/${encodeURIComponent(m)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: requestBody({ contents, systemInstruction, generationConfig, tools }),
        signal: withTimeout(signal),
      })
    } catch (err) {
      throw requestFailed(err, signal)
    }
    const body = await res.json().catch(() => null)
    if (!res.ok) {
      const err = new GeminiError(`Gemini HTTP ${res.status}: ${body?.error?.status ?? ''}`.trim(), { status: res.status })
      const retryAfter = Number(res.headers.get('retry-after'))
      if (retryAfter > 0) err.retryAfterMs = retryAfter * 1000
      throw err
    }
    const candidate = body?.candidates?.[0]
    const text = candidate?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
    const g = candidate?.groundingMetadata
    const grounding = g
      ? {
          chunks: (g.groundingChunks ?? []).map((c) => ({ uri: c.web?.uri ?? null, title: c.web?.title ?? null })),
          supports: (g.groundingSupports ?? []).map((s) => ({ text: s.segment?.text ?? '', chunks: s.groundingChunkIndices ?? [] })),
          suggestionsHtml: g.searchEntryPoint?.renderedContent ?? null,
        }
      : null
    // Which safety categories were flagged (category and probability only), for the logs when a reply is blocked.
    const flagged = (candidate?.safetyRatings ?? body?.promptFeedback?.safetyRatings ?? []).filter((r) => r.blocked || (r.probability && r.probability !== 'NEGLIGIBLE')).map((r) => `${r.category}:${r.probability}${r.blocked ? ':blocked' : ''}`)
    return { text, finishReason: candidate?.finishReason ?? body?.promptFeedback?.blockReason ?? 'UNKNOWN', usage: body?.usageMetadata, grounding, ...(flagged.length ? { safety: flagged } : {}) }
  }

  /**
   * Owner request 2026-11-19: the same answer call, streamed (streamGenerateContent, server-sent events), so the
   * model router can see when the first words arrive. Same model, settings and safety filter as answer().
   * onText gets the text so far. No retry here: the router moves on to a backup instead.
   */
  async function streamOnce({ model: m, contents, systemInstruction, generationConfig, signal, onText }) {
    let res
    try {
      res = await fetchImpl(`${BASE}/${encodeURIComponent(m)}:streamGenerateContent?alt=sse`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: requestBody({ contents, systemInstruction, generationConfig }),
        signal: withTimeout(signal),
      })
    } catch (err) {
      throw requestFailed(err, signal)
    }
    if (!res.ok) {
      const body = await res.json().catch(() => null)
      const err = new GeminiError(`Gemini HTTP ${res.status}: ${(Array.isArray(body) ? body[0] : body)?.error?.status ?? ''}`.trim(), { status: res.status })
      const retryAfter = Number(res.headers.get('retry-after'))
      if (retryAfter > 0) err.retryAfterMs = retryAfter * 1000
      throw err
    }
    const decoder = new TextDecoder()
    let buffer = ''
    let text = ''
    let finishReason = 'UNKNOWN'
    let flagged = []
    try {
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true })
        let nl
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl).trim()
          buffer = buffer.slice(nl + 1)
          if (!line.startsWith('data:')) continue
          let event
          try {
            event = JSON.parse(line.slice(5))
          } catch {
            continue
          }
          const candidate = event.candidates?.[0]
          // Thought summaries (if any) are not part of the answer.
          const delta = (candidate?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('')
          if (candidate?.finishReason) finishReason = candidate.finishReason
          else if (event.promptFeedback?.blockReason) finishReason = event.promptFeedback.blockReason
          const ratings = candidate?.safetyRatings ?? event.promptFeedback?.safetyRatings ?? []
          const f = ratings.filter((r) => r.blocked || (r.probability && r.probability !== 'NEGLIGIBLE')).map((r) => `${r.category}:${r.probability}${r.blocked ? ':blocked' : ''}`)
          if (f.length) flagged = f
          if (delta) {
            text += delta
            onText?.(text)
          }
        }
      }
    } catch (err) {
      throw requestFailed(err, signal)
    }
    return { text, finishReason, model: m, ...(flagged.length ? { safety: flagged } : {}) }
  }

  /**
   * Embeddings for retrieval (Phase 7). taskType RETRIEVAL_DOCUMENT for indexed chunks, RETRIEVAL_QUERY for
   * questions. Sent in batches of 100 (the API maximum), with the same single retry as answers.
   */
  async function embed(texts, { taskType = 'RETRIEVAL_DOCUMENT' } = {}, attempt = 1) {
    const out = []
    for (let i = 0; i < texts.length; i += 100) {
      const batch = texts.slice(i, i + 100)
      try {
        out.push(...(await embedOnce(batch, taskType)))
      } catch (err) {
        if (attempt < 2 && RETRYABLE.has(err.status)) {
          await wait(Math.min(err.retryAfterMs ?? 1500, 3000))
          out.push(...(await embed(batch, { taskType }, attempt + 1)))
        } else throw err
      }
    }
    return out
  }

  async function embedOnce(texts, taskType) {
    let res
    try {
      res = await fetchImpl(`${BASE}/${encodeURIComponent(embedModel)}:batchEmbedContents`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          requests: texts.map((text) => ({ model: `models/${embedModel}`, content: { parts: [{ text }] }, taskType, outputDimensionality: embedDimensions })),
        }),
        signal: AbortSignal.timeout(Math.min(timeoutMs, 15000)),
      })
    } catch (err) {
      throw new GeminiError(err?.name === 'TimeoutError' ? 'Gemini embedding timed out' : 'Gemini embedding request failed', { code: 'AI_UNAVAILABLE' })
    }
    const body = await res.json().catch(() => null)
    if (!res.ok) throw new GeminiError(`Gemini embedding HTTP ${res.status}: ${body?.error?.status ?? ''}`.trim(), { status: res.status })
    const vectors = (body?.embeddings ?? []).map((e) => e.values)
    if (vectors.length !== texts.length || vectors.some((v) => v?.length !== embedDimensions)) throw new GeminiError('Gemini returned malformed embeddings')
    return vectors
  }

  return {
    model,
    guardModel,
    embedModel,
    embedDimensions,
    embed,

    /** Scope classifier: small model, temperature 0, JSON only. */
    async classify(question, { instruction, schema, signal }) {
      const r = await generate({
        model: guardModel,
        systemInstruction: instruction,
        contents: [{ role: 'user', parts: [{ text: `<question>\n${question}\n</question>` }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 1200, responseMimeType: 'application/json', responseSchema: schema, thinkingConfig: { thinkingLevel: 'minimal' } },
        signal,
      })
      return JSON.parse(r.text)
    },

    /** Grounded answer. */
    async answer({ systemInstruction, contents }) {
      // Thinking 'low': about 2.5 s per answer in tests (default thinking took up to 33 s, too slow for voice).
      const generationConfig = { temperature, maxOutputTokens, ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}) }
      try {
        return { ...(await generate({ model, systemInstruction, contents, generationConfig })), model }
      } catch (err) {
        // Quota used up on the main model: answer with the fallback model instead of failing (same rules and guard).
        if (!useFallback(err) || !fallbackModel || fallbackModel === model) throw err
        return { ...(await generate({ model: fallbackModel, systemInstruction, contents, generationConfig })), model: fallbackModel }
      }
    },

    /** The same grounded answer, streamed, with the main model and the same settings (used by the model router). */
    async answerStream({ systemInstruction, contents, signal, onText }) {
      const generationConfig = { temperature, maxOutputTokens, ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}) }
      return streamOnce({ model, systemInstruction, contents, generationConfig, signal, onText })
    },

    /**
     * Owner request (2026-11-16): a short background answer grounded with Google Search. Returns the text with
     * Google's grounding metadata: the web pages used (chunks), which parts of the text each page supports
     * (supports), and the search-suggestion HTML that Google's terms require to be shown with the answer.
     */
    async searchAnswer({ systemInstruction, contents }) {
      const generationConfig = { temperature: 0.2, maxOutputTokens, ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}) }
      const run = async (m) => {
        const r = await generate({ model: m, systemInstruction, contents, generationConfig, tools: [{ google_search: {} }] })
        return { ...r, model: m }
      }
      try {
        return await run(model)
      } catch (err) {
        if (!useFallback(err) || !fallbackModel || fallbackModel === model) throw err
        return run(fallbackModel)
      }
    },

    /**
     * Phase 8: translates an answer that has already been checked in English. Temperature 0; the result is
     * checked again in code (answer.js) before it is used.
     */
    async translate({ systemInstruction, text, signal }) {
      const contents = [{ role: 'user', parts: [{ text: `<text>\n${text}\n</text>` }] }]
      const generationConfig = { temperature: 0, maxOutputTokens: 1500, thinkingConfig: { thinkingLevel: 'minimal' } }
      const m = translateModel || model
      try {
        return { ...(await generate({ model: m, systemInstruction, contents, generationConfig, signal })), model: m }
      } catch (err) {
        if (!useFallback(err) || !fallbackModel || fallbackModel === m || signal?.aborted) throw err
        return { ...(await generate({ model: fallbackModel, systemInstruction, contents, generationConfig, signal })), model: fallbackModel }
      }
    },
  }
}
