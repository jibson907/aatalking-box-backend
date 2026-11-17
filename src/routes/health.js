import { Router } from 'express'
import { readFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))

/**
 * GET /api/health → { status, uptimeSec, db, version, time }.
 * 200 when the database is connected, 503 otherwise. No configuration values are revealed.
 */
export function healthRouter({ dbState }) {
  const router = Router()
  router.get('/', (req, res) => {
    const db = dbState()
    const healthy = db === 'connected'
    res.set('Cache-Control', 'no-store')
    res.status(healthy ? 200 : 503).json({
      ok: healthy,
      data: { status: healthy ? 'ok' : 'degraded', uptimeSec: Math.round(process.uptime()), db, version, time: new Date().toISOString() },
      ...(healthy ? {} : { error: { code: 'DB_UNAVAILABLE', message: 'The database is not available right now.' } }),
    })
  })
  return router
}
