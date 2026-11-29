// Long-running server (npm start; Render or any always-on host). On Vercel, index.js is used instead.
import { parseEnv } from './config/env.js'
import { connectDb, disconnectDb } from './config/db.js'
import { composeApi } from './compose.js'

let env
try {
  env = parseEnv()
} catch (err) {
  console.error(err.message) // configuration problems only; never contains secret values
  process.exit(1)
}

const { app, logger } = composeApi(env)
const stopping = new AbortController()

const server = app.listen(env.PORT, () => logger.info({ port: env.PORT, env: env.NODE_ENV }, 'AA Talking Box API listening'))
server.requestTimeout = 30_000
server.headersTimeout = 35_000

// The API starts even if the database is not reachable yet; /api/health reports it until it connects.
connectDb({ uri: env.MONGODB_URI, dbName: env.MONGODB_DB_NAME, dnsServers: env.DNS_SERVERS, logger, signal: stopping.signal })

async function shutdown(signal) {
  logger.info({ signal }, 'shutting down')
  stopping.abort()
  server.close()
  await disconnectDb().catch(() => {})
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandled promise rejection'))
