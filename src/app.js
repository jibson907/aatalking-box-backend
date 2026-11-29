import express from 'express'
import { pinoHttp } from 'pino-http'
import { randomUUID } from 'node:crypto'
import { securityHeaders, corsAllowlist, globalRateLimit } from './middleware/security.js'
import { notFound, errorHandler } from './middleware/errors.js'
import { healthRouter } from './healthRoutes.js'
import { chatRouter } from './chat/chatRoutes.js'
import { manifestoRouter } from './knowledge/manifestoRoutes.js'
import { adminRouter } from './admin/adminRoutes.js'
import { metaRouter } from './social/metaRoutes.js'
import { voiceRouter } from './voice/voiceRoutes.js'

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/
const NOOP_STORE = { open: async () => ({ id: null, history: [] }), save: async () => null }

/**
 * Builds the Express app without connecting to anything, so tests can use it directly.
 * server.js adds the database connection and starts listening.
 */
export function createApp({ env, logger, dbState, answerQuestion = null, store = NOOP_STORE, listDocuments = async () => [], admin = null, meta = null, prewritten = null, metrics = undefined, transcriber = null }) {
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', env.TRUST_PROXY) // correct client IPs behind Render/Vercel for rate limiting
  app.set('json spaces', 0)

  app.use(
    pinoHttp({
      logger,
      // Reuse a sane incoming X-Request-Id (so frontend and server logs line up), otherwise make one.
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id']
        const id = typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : randomUUID()
        res.setHeader('X-Request-Id', id)
        return id
      },
      // Log only what is needed: no IP addresses, no headers, no bodies.
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
      customLogLevel: (req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
      // Health checks run every few seconds on hosting platforms; database problems are logged by config/db.js.
      autoLogging: { ignore: (req) => (req.originalUrl || req.url) === '/api/health' },
    }),
  )

  app.use(securityHeaders())
  app.use(corsAllowlist(env.FRONTEND_URL))

  const api = express.Router()
  // Phase 13: Meta webhook (only when META_ENABLED). Before the per-IP limit: Meta delivers everyone's messages
  // from a few addresses, and every call is authenticated by its HMAC signature instead (per-person limit inside).
  if (meta) api.use('/webhooks/meta', metaRouter({ env, logger, ...meta }))
  api.use(globalRateLimit(env.RATE_LIMIT_GLOBAL_PER_MIN))
  // Phase 12: the protected admin area has its own body parsers (larger JSON, file uploads), so it comes first.
  if (admin) api.use('/admin', adminRouter({ env, ...admin }))
  // Device microphone recordings (raw audio, before the JSON parser).
  api.use('/voice', voiceRouter({ env, transcriber, logger }))
  api.use(express.json({ limit: '16kb', strict: true }))
  api.use('/health', healthRouter({ dbState }))
  api.use('/chat', chatRouter({ env, answerQuestion, store, prewritten, metrics }))
  api.use('/manifesto', manifestoRouter({ listDocuments, isDbConnected: () => dbState() === 'connected' }))
  api.use(notFound)

  app.use('/api', api)
  app.use(notFound)
  app.use(errorHandler)
  return app
}
