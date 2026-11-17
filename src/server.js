import { parseEnv } from './config/env.js'
import { connectDb, disconnectDb, dbState, isDbConnected } from './config/db.js'
import { createGemini, geminiOptions } from './services/ai/gemini.js'
import { createAnswerer } from './services/ai/answer.js'
import { createRetriever } from './services/knowledge/retrieve.js'
import { createConversationStore } from './services/conversations.js'
import { createLogger } from './lib/logger.js'
import { createApp } from './app.js'
import { listApprovedDocuments } from './routes/manifesto.js'
import { createKnowledgeAdmin } from './services/admin/knowledge.js'
import { createUserAdmin } from './services/admin/users.js'
import { createMetaClient } from './services/social/meta.js'

let env
try {
  env = parseEnv()
} catch (err) {
  console.error(err.message) // configuration problems only; never contains secret values
  process.exit(1)
}

const logger = createLogger({ level: env.LOG_LEVEL })
// Without a Gemini key the chat endpoint answers 503 AI_UNAVAILABLE (production refuses to start without it).
const gemini = env.GEMINI_API_KEY ? createGemini(geminiOptions(env)) : null
const answerQuestion = gemini
  ? createAnswerer({
      gemini,
      // Hybrid retrieval (Phase 7): keyword plus meaning search over approved A–D chunks.
      retrieve: createRetriever({
        isDbConnected,
        logger,
        embedQuery: async (q) => (await gemini.embed([q], { taskType: 'RETRIEVAL_QUERY' }))[0],
        embedModel: gemini.embedModel,
        limit: env.RETRIEVAL_TOP_K,
        minSimilarity: env.RETRIEVAL_MIN_SIMILARITY,
        margin: env.RETRIEVAL_MARGIN,
      }),
      logger,
    })
  : null
if (!answerQuestion) logger.warn('GEMINI_API_KEY is not set: /api/chat is unavailable')
const store = createConversationStore({ enabled: env.STORE_MESSAGES, retentionDays: env.RETENTION_CONVERSATION_DAYS, isDbConnected, logger })
// Phase 12: admin knowledge management (approvals rebuild the index, with embeddings when Gemini is configured).
const admin = {
  knowledge: createKnowledgeAdmin({
    auditDays: env.RETENTION_AUDIT_DAYS, logger, embedModel: gemini?.embedModel ?? null,
    embed: gemini && ((texts) => gemini.embed(texts, { taskType: 'RETRIEVAL_DOCUMENT' })),
  }),
  users: createUserAdmin({ auditDays: env.RETENTION_AUDIT_DAYS }),
}
if (!env.ADMIN_SESSION_SECRET) logger.warn('ADMIN_SESSION_SECRET is not set: the admin area is unavailable')
// Phase 13: Messenger / Instagram replies, only when switched on (docs/meta-integration.md). Never WhatsApp.
const meta = env.META_ENABLED && answerQuestion
  ? { answerQuestion, store, client: createMetaClient({ pageAccessToken: env.META_PAGE_ACCESS_TOKEN, graphVersion: env.META_GRAPH_VERSION }) }
  : null
if (env.META_ENABLED && !answerQuestion) logger.warn('META_ENABLED but no Gemini key: Meta replies are off')
const app = createApp({ env, logger, dbState, answerQuestion, store, listDocuments: listApprovedDocuments, admin, meta })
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
