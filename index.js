// Vercel entry point (Vercel runs the Express app exported here; nothing listens on a port).
// npm start / Render use src/server.js instead. Both build the same API with src/compose.js.
//
// Two differences from the long-running server:
// - Missing or invalid settings do not crash the function (Vercel's "FUNCTION_INVOCATION_FAILED"): every request
//   gets a 503 that names the missing settings (names only, never values), so the page shows an error at once
//   instead of waiting for a server that will never start.
// - The database connection starts when the function starts; a request waits for it (at most 8 s) so the first
//   question after a cold start is answered with the knowledge base.
import express from 'express'
import { parseEnv } from './src/config/env.js'
import { connectDb } from './src/config/db.js'
import { composeApi } from './src/compose.js'

const DB_WAIT_MS = 8000

function notConfigured(err) {
  const missing = [...String(err.message).matchAll(/^\s*-\s*([A-Z0-9_]+):/gm)].map((m) => m[1])
  console.error(err.message) // configuration problems only; never contains secret values
  const app = express()
  app.disable('x-powered-by')
  app.use((req, res) => {
    res.status(503).json({
      ok: false,
      data: null,
      error: {
        code: 'SERVER_NOT_CONFIGURED',
        message: `The server is missing settings${missing.length ? `: ${[...new Set(missing)].join(', ')}` : ''}. Add them in the hosting dashboard and redeploy.`,
      },
    })
  })
  return app
}

function configured(env) {
  const { app: api, logger } = composeApi(env)
  const connected = connectDb({ uri: env.MONGODB_URI, dbName: env.MONGODB_DB_NAME, dnsServers: env.DNS_SERVERS, logger, maxDelayMs: 5000 }).catch(() => false)
  const app = express()
  app.disable('x-powered-by')
  app.use(async (req, res, next) => {
    await Promise.race([connected, new Promise((r) => setTimeout(r, DB_WAIT_MS).unref())])
    next()
  })
  app.use(api)
  process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandled promise rejection'))
  return app
}

let app
try {
  app = configured(parseEnv())
} catch (err) {
  app = notConfigured(err)
}

export default app
