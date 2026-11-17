import { Router } from 'express'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { rateLimit } from 'express-rate-limit'
import { maskPII } from '../lib/privacy.js'
import { sendError } from '../middleware/errors.js'
import { LANGUAGES, INPUT_MODES, MAX_USER_MESSAGE, PRIORITY_CATEGORIES } from '../models/enums.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

// docs/api-documentation.md "POST /api/chat". Unknown fields are stripped.
const body = z.object({
  message: z.string().trim().min(1, 'Please type a question.').max(MAX_USER_MESSAGE),
  language: z.enum(LANGUAGES).default('en'),
  inputMode: z.enum(INPUT_MODES).default('text'),
  conversationId: z.string().regex(/^[a-f0-9]{24}$/i).optional().nullable(),
  topic: z.enum(PRIORITY_CATEGORIES).optional().nullable(), // set when the question came from a card (retrieval hint)
})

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

export function chatRouter({ env, answerQuestion, store }) {
  const router = Router()
  router.post(
    '/',
    limiter(60_000, env.RATE_LIMIT_CHAT_PER_MIN),
    limiter(24 * 60 * 60_000, env.RATE_LIMIT_CHAT_PER_DAY),
    session,
    limiter(60_000, env.RATE_LIMIT_CHAT_SESSION_PER_MIN, (req) => `session:${req.sessionId}`),
    async (req, res, next) => {
      try {
        if (!answerQuestion) return sendError(res, 503, 'AI_UNAVAILABLE', 'The assistant is not available right now.')
        const input = body.parse(req.body ?? {})
        // Personal details are removed before the question goes to the AI service or the database.
        const question = maskPII(input.message)

        const conv = await store.open({ conversationId: input.conversationId, sessionId: req.sessionId, language: input.language })
        const result = await answerQuestion({ question, language: input.language, topic: input.topic ?? null, history: conv.history })
        const messageId = await store.save(conv.id, { question, inputMode: input.inputMode, language: result.language ?? input.language, result })

        req.log?.info({ scope: result.scope, grounded: result.grounded, reason: result.reason, sources: result.sources.length }, 'chat answered')
        res.json({
          ok: true,
          data: {
            conversationId: conv.id,
            messageId,
            answer: result.answer,
            scope: result.scope,
            grounded: result.grounded,
            language: result.language ?? input.language, // the language the answer is in (Phase 8)
            sources: result.sources.map(({ refType, refId, ...s }) => s),
            // Google's search-suggestion chip (HTML), required to be shown with answers grounded by Google Search.
            ...(result.searchSuggestions ? { searchSuggestions: result.searchSuggestions } : {}),
          },
        })
      } catch (err) {
        next(err)
      }
    },
  )
  return router
}
