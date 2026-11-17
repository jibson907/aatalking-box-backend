import dns from 'node:dns'
import mongoose from 'mongoose'
import { redactUri } from './env.js'

// Mongoose readyState → the words used by GET /api/health.
const STATES = { 0: 'disconnected', 1: 'connected', 2: 'connecting', 3: 'disconnecting' }

export const dbState = () => STATES[mongoose.connection.readyState] ?? 'unknown'
export const isDbConnected = () => mongoose.connection.readyState === 1

mongoose.set('strictQuery', true)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Connects to MongoDB, retrying with back-off if the first attempt fails (for example when the
 * cluster is waking up or the network is down). The HTTP server keeps running meanwhile and
 * /api/health reports the database as unavailable. After the first success, the driver reconnects
 * by itself. Errors are logged without the user name or password.
 */
export async function connectDb({ uri, dbName, logger, dnsServers = [], maxDelayMs = 30000, signal } = {}) {
  if (!uri) {
    logger.warn('MONGODB_URI is not set: running without a database')
    return false
  }
  applyDnsServers(dnsServers, logger)

  mongoose.connection.on('disconnected', () => logger.warn('MongoDB disconnected'))
  mongoose.connection.on('reconnected', () => logger.info('MongoDB reconnected'))

  for (let attempt = 1, delay = 1000; !signal?.aborted; attempt++, delay = Math.min(delay * 2, maxDelayMs)) {
    try {
      await mongoose.connect(uri, {
        dbName,
        serverSelectionTimeoutMS: 10000,
        maxPoolSize: 10,
        appName: 'aa-talking-box',
      })
      logger.info({ dbName }, 'MongoDB connected')
      return true
    } catch (err) {
      logger.error({ attempt, err: { name: err.name, message: redactUri(err.message) } }, `MongoDB connection failed, retrying in ${delay / 1000}s`)
      await sleep(delay)
    }
  }
  return false
}

export const disconnectDb = () => mongoose.disconnect()

/** Uses the given DNS servers for this process (only when DNS_SERVERS is set). */
export function applyDnsServers(servers, logger) {
  if (!servers?.length) return
  dns.setServers(servers)
  logger?.info({ dnsServers: servers }, 'using DNS_SERVERS for lookups')
}
