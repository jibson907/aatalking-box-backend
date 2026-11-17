// One-off connection check: `npm run check:db`. Connects, pings, reports the server version, disconnects.
// Prints nothing secret (the connection string is never shown).
import mongoose from 'mongoose'
import { parseEnv, redactUri } from '../config/env.js'
import { applyDnsServers } from '../config/db.js'

const env = parseEnv()
if (!env.MONGODB_URI) {
  console.error('MONGODB_URI is not set in backend/.env')
  process.exit(1)
}

applyDnsServers(env.DNS_SERVERS, { info: (_, msg) => console.log(msg) })

try {
  const started = Date.now()
  await mongoose.connect(env.MONGODB_URI, { dbName: env.MONGODB_DB_NAME, serverSelectionTimeoutMS: 15000 })
  const admin = mongoose.connection.db.admin()
  await admin.ping()
  const { version } = await admin.serverInfo()
  console.log(`OK: connected to database "${env.MONGODB_DB_NAME}" (MongoDB ${version}) in ${Date.now() - started} ms`)
  await mongoose.disconnect()
} catch (err) {
  console.error(`FAILED: ${err.name}: ${redactUri(err.message)}`)
  process.exit(1)
}
