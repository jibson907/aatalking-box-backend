import { Router } from 'express'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { rateLimit } from 'express-rate-limit'
import { maskPII } from '../lib/privacy.js'
import { sendError } from '../middleware/errors.js'
import { LANGUAGES, INPUT_MODES, MAX_USER_MESSAGE, CATEGORIES } from '../models/enums.js'
import { fixedText } from '../services/ai/fixedTexts.js'
import { PRESET_IDS } from '../services/ai/prewritten.js'
import { summarise } from '../services/metrics.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

// docs/api-documentation.md "POST /api/chat". Unknown fields are stripped.
const body = z.object({
  message: z.string().trim().min(1, 'Please type a question.').max(MAX_USER_MESSAGE),
  language: z.enum(LANGUAGES).default('en'),
  inputMode: z.enum(INPUT_MODES).default('text'),
  conversationId: z.string().regex(/^[a-f0-9]{24}$/i).optional().nullable(),
  topic: z.enum(CATEGORIES).optional().nullable(), // set when the question came from a card (retrieval hint)
  preset: z.enum(PRESET_IDS).optional().nullable(), // a picture card or "Why Vote ADC?": pre-written answer, no AI call
})
const voiceBody = z.object({ metricId: z.string().regex(UUID), voiceMs: z.number().int().min(0).max(120000) })

const limiter = (windowMs, limit, keyGenerator) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    ...(keyGenerator ? { keyGenerator } : {}),
    handler: (req, res) => {
      res.set('Retry-After', String(Math.max(1, Math.ceil((req.rateLimit.resetTime - Date.now()) / 1000))))
      sendError(res, 429, 'RATE_LIMITED', 'You are asking questions too quickly. Please wait a moment and try again.')
    },
  })

/** Anonymous visitor session: a valid X-Session-Id is reused, otherwise a new one is issued. */
function session(req, res, next) {
  const incoming = req.get('X-Session-Id')
  req.sessionId = incoming && UUID.test(incoming) ? incoming : randomUUID()
  res.set('X-Session-Id', req.sessionId)
  next()
}

const NO_METRICS = { record: async () => {}, voice: async () => false }

/**
 * Owner request 2026-11-19:
 * - `Accept: text/event-stream` → the answer is streamed (events "text" with the checked text so far, then "done"
 *   with the full answer and its sources). Without it, the JSON response is unchanged.
 * - If no answer has started within ANSWER_DEADLINE_MS (15 s), every model request is cancelled and the friendly
 *   "busy" message is sent in the visitor's language: the spinner never runs forever.
 * - Picture cards and "Why Vote ADC?" (preset) are answered from the pre-written answers, with no AI call.
 * - Each question is logged and recorded for /stats: which model answered, time to first word, total time, errors.
 */
export function chatRouter({ env, answerQuestion, store, prewritten = null, metrics = NO_METRICS }) {
  const router = Router()
  const deadlineMs = env.ANSWER_DEADLINE_MS ?? 15000
  // Counted from the moment the question arrives (database time included), with room to send the reply in time.
  const SEND_MARGIN_MS = 1500

  router.post(
    '/',
    limiter(60_000, env.RATE_LIMIT_CHAT_PER_MIN),
    limiter(24 * 60 * 60_000, env.RATE_LIMIT_CHAT_PER_DAY),
    session,
    limiter(60_000, env.RATE_LIMIT_CHAT_SESSION_PER_MIN, (req) => `session:${req.sessionId}`),
    async (req, res, next) => {
      const t0 = Date.now()
      let streaming = false
      try {
        if (!answerQuestion) return sendError(res, 503, 'AI_UNAVAILABLE', 'The assistant is not available right now.')
        const input = body.parse(req.body ?? {})
        // Personal details are removed before the question goes to the AI service or the database.
        const question = maskPII(input.message)
        const conv = await store.open({ conversationId: input.conversationId, sessionId: req.sessionId, language: input.language })
        const metricId = randomUUID()

        streaming = /text\/event-stream/.test(req.get('accept') ?? '')
        const send = (event, data) => streaming && !res.writableEnded && res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        if (streaming) {
          res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' })
          res.flushHeaders()
        }

        const controller = new AbortController()
        // The visitor left (closed the page or pressed Stop): cancel the model requests.
        res.on('close', () => !res.writableEnded && controller.abort())
        const trace = []
        let firstAt = null
        const onText = streaming
          ? (text) => {
              firstAt ??= Date.now()
              send('text', { text })
            }
          : null

        let result = input.preset && prewritten ? prewritten({ id: input.preset, language: input.language, history: conv.history }) : null
        let busy = false
        if (result) {
          firstAt = Date.now()
        } else {
          result = await new Promise((resolve) => {
            const busyResult = () => ({ answer: fixedText('busy', input.language), scope: 'in_scope', grounded: false, sources: [], language: input.language, reason: 'deadline' })
            // Nothing shown within the deadline → busy message. Once text is showing, it may finish (hard cap +15 s).
            const timer = setTimeout(function check() {
              if (firstAt && Date.now() - t0 < deadlineMs + 15000) return void (timer2 = setTimeout(check, 1000))
              busy = true
              controller.abort()
              resolve(busyResult())
            }, Math.max(1000, deadlineMs - SEND_MARGIN_MS - (Date.now() - t0)))
            let timer2 = null
            answerQuestion({ question, language: input.language, topic: input.topic ?? null, history: conv.history, signal: controller.signal, trace, onText })
              .then(resolve, (err) => {
                req.log?.error({ err: { name: err.name, code: err.code } }, 'answer failed')
                busy = true
                resolve(busyResult())
              })
              .finally(() => (clearTimeout(timer), clearTimeout(timer2)))
          })
          if (result.reason === 'all_models_failed') busy = true
        }
        if (res.writableEnded || (controller.signal.aborted && !busy)) return // the visitor left

        // The "busy" message is not an answer: it is sent at once and not stored in the conversation.
        const messageId = busy ? null : await store.save(conv.id, { question, inputMode: input.inputMode, language: result.language ?? input.language, result })
        const totalMs = Date.now() - t0
        const m = summarise({ trace, result, firstWordMs: firstAt ? firstAt - t0 : null, totalMs, busy })
        // Never contains keys or the question: which model, how fast, what failed.
        req.log?.info({ scope: result.scope, grounded: result.grounded, reason: result.reason, sources: result.sources.length, model: m.model, firstWordMs: m.firstWordMs, totalMs, errors: m.problems }, 'chat answered')
        req.log?.debug({ calls: trace.map((c) => ({ purpose: c.purpose, model: c.model, firstWordMs: c.firstWordMs, totalMs: c.totalMs, attempts: c.attempts })) }, 'model calls')
        metrics.record(metricId, m).catch(() => {})

        const data = {
          conversationId: conv.id,
          messageId,
          metricId,
          answer: result.answer,
          scope: result.scope,
          grounded: result.grounded,
          language: result.language ?? input.language, // the language the answer is in (Phase 8)
          sources: result.sources.map(({ refType, refId, ...s }) => s),
          ...(result.audioUrl ? { audioUrl: result.audioUrl } : {}), // pre-recorded clip of a pre-written answer
          // Google's search-suggestion chip (HTML), required to be shown with answers grounded by Google Search.
          ...(result.searchSuggestions ? { searchSuggestions: result.searchSuggestions } : {}),
        }
        if (streaming) {
          send('done', data)
          return void res.end()
        }
        res.json({ ok: true, data })
      } catch (err) {
        if (!streaming || res.writableEnded) return next(err)
        // Headers already sent: finish the stream with the friendly message instead of an error page.
        req.log?.error({ err: { name: err.name, code: err.code } }, 'chat stream failed')
        const language = LANGUAGES.includes(req.body?.language) ? req.body.language : 'en'
        res.write(`event: done\ndata: ${JSON.stringify({ answer: fixedText('busy', language), scope: 'in_scope', grounded: false, language, sources: [] })}\n\n`)
        res.end()
      }
    },
  )

  /** The browser reports how long the voice took to start after the text was complete (for /stats). */
  router.post('/voice-metric', limiter(60_000, env.RATE_LIMIT_CHAT_PER_MIN * 2), async (req, res, next) => {
    try {
      const { metricId, voiceMs } = voiceBody.parse(req.body ?? {})
      await metrics.voice(metricId, voiceMs)
      res.status(204).end()
    } catch (err) {
      next(err)
    }
  })
  return router
}
