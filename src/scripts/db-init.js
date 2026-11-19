// `npm run db:init`: creates the 10 collections and their indexes (including the TTL indexes) in the
// configured database, then lists what exists. Safe to run again. It inserts NO data: the knowledge
// base is filled only with verified content in Phase 6. Prints nothing secret.
import mongoose from 'mongoose'
import { parseEnv, redactUri } from '../config/env.js'
import { applyDnsServers } from '../config/db.js'
import { ALL_MODELS } from '../models/index.js'

const env = parseEnv()
if (!env.MONGODB_URI) {
  console.error('MONGODB_URI is not set in backend/.env')
  process.exit(1)
}
applyDnsServers(env.DNS_SERVERS)

try {
  await mongoose.connect(env.MONGODB_URI, { dbName: env.MONGODB_DB_NAME, serverSelectionTimeoutMS: 15000, autoIndex: false })
  console.log(`Database "${env.MONGODB_DB_NAME}"`)
  for (const Model of ALL_MODELS) {
    await Model.createCollection()
    const dropped = await Model.syncIndexes() // creates missing indexes, removes ones no longer defined
    const indexes = await Model.collection.indexes()
    const count = await Model.estimatedDocumentCount()
    const ttl = indexes.filter((i) => i.expireAfterSeconds !== undefined).map((i) => i.name)
    console.log(
      `  ${Model.collection.collectionName.padEnd(17)} ${String(indexes.length).padStart(2)} indexes` +
        `${ttl.length ? ` (TTL: ${ttl.join(', ')})` : ''}` +
        `${dropped.length ? ` · removed old: ${dropped.join(', ')}` : ''} · ${count} documents`,
    )
  }
  await mongoose.disconnect()
  console.log('OK')
} catch (err) {
  console.error(`FAILED: ${err.name}: ${redactUri(err.message)}`)
  process.exit(1)
}
