import { parseEnv } from './config/env.js'
import { connectDb, disconnectDb, dbState, isDbConnected } from './config/db.js'
import { createGemini, geminiOptions } from './services/ai/gemini.js'
import { createAnswerer } from './services/ai/answer.js'
import { createRetriever } from './services/knowledge/retrieve.js'
import { createConversationStore } from './services/conversations.js'
import { createLogger } from './lib/logger.js'
import { createApp } from './app.js'
import { Manifesto } from './models/index.js'
import { listApprovedDocuments } from './routes/manifesto.js'
import { createKnowledgeAdmin } from './services/admin/knowledge.js'
import { createUserAdmin } from './services/admin/users.js'
import { createMetaClient } from './services/social/meta.js'
import { createModelRouter } from './services/ai/modelRouter.js'
import { backupModelsFromEnv } from './services/ai/backupModels.js'
import { createPrewritten } from './services/ai/prewritten.js'
import { createMetrics } from './services/metrics.js'
import { createTranscriber } from './services/ai/transcribe.js'

let env
try {
  env = parseEnv()
} catch (err) {
  console.error(err.message) // configuration problems only; never contains secret values
  process.exit(1)
}

const logger = createLogger({ level: env.LOG_LEVEL })
// Without a Gemini key the chat endpoint answers 503 AI_UNAVAILABLE (production refuses to start without it).
const main = env.GEMINI_API_KEY ? createGemini(geminiOptions(env)) : null
// Owner request 2026-11-19: Gemini stays the main model with all its settings; backups only step in when it is
// slow (no first word within 3 s) or fails. Same prompts, same checks (services/ai/modelRouter.js).
const backups = backupModelsFromEnv(env, { logger })
const gemini = main
  ? createModelRouter({
      main, backups, logger, headStartMs: env.BACKUP_HEAD_START_MS, firstWordMs: env.BACKUP_FIRST_WORD_MS, restMs: env.MODEL_REST_MS,
      testMainDelayMs: env.TEST_MAIN_DELAY_MS, testFail: env.TEST_FAIL_MODELS,
    })
  : null
if (gemini) logger.info({ main: gemini.model, backups: gemini.backups, ...(env.TEST_MAIN_DELAY_MS ? { testMainDelayMs: env.TEST_MAIN_DELAY_MS } : {}), ...(env.TEST_FAIL_MODELS.length ? { testFail: env.TEST_FAIL_MODELS } : {}) }, 'AI models ready')
// The question's embedding (a Gemini call) gets at most 2.5 s and is skipped while Gemini is resting after a rate
// limit; the keyword search alone is used then (keeps the 15 s deadline).
const embedQuestion = async (q) => {
  if (gemini.isResting?.('main')) throw new Error('main model resting: keyword search only')
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('embedding timed out')), 2500).unref())
  return (await Promise.race([gemini.embed([q], { taskType: 'RETRIEVAL_QUERY' }), timeout]))[0]
}
const answerQuestion = gemini
  ? createAnswerer({
      gemini,
      // Hybrid retrieval (Phase 7): keyword plus meaning search over approved A–D chunks.
      retrieve: createRetriever({
        isDbConnected,
        logger,
        embedQuery: embedQuestion,
        embedModel: gemini.embedModel,
        limit: env.RETRIEVAL_TOP_K,
        minSimilarity: env.RETRIEVAL_MIN_SIMILARITY,
        margin: env.RETRIEVAL_MARGIN,
      }),
      logger,
      // "Is there a joint manifesto?" is answered from what is actually approved (checked at most once a minute).
      sourceStatus: cachedSourceStatus(),
      style: env.ANSWER_STYLE,
    })
  : null

function cachedSourceStatus() {
  let cache = { at: 0, value: { joint: false, party: false } }
  return async () => {
    if (Date.now() - cache.at < 60_000 || !isDbConnected()) return cache.value
    const classes = await Manifesto.distinct('verificationStatus', { reviewStatus: 'approved' })
    cache = { at: Date.now(), value: { joint: classes.includes('A'), party: classes.includes('B') } }
    return cache.value
  }
}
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
// Pre-written answers for the picture cards and "Why Vote ADC?" (no AI call), and the per-question metrics (/stats).
const prewritten = createPrewritten({ campaign: env.ANSWER_STYLE === 'campaign' })
const metrics = createMetrics({ isDbConnected, logger })
admin.stats = async ({ days }) => ({ ...(await metrics.summary({ days })), now: gemini?.status?.() ?? [] })
// Device microphone first (owner request 2026-11-23): recordings → text with Groq Whisper; the browser's own speech
// recognition is the backup (and is used for Igbo, which Whisper does not support).
const transcriber = env.GROQ_API_KEY ? createTranscriber({ apiKey: env.GROQ_API_KEY, models: env.VOICE_TRANSCRIBE_MODELS, restMs: env.MODEL_REST_MS }) : null
if (!transcriber) logger.warn('GROQ_API_KEY is not set: device-microphone voice is off (browser speech recognition only)')
const app = createApp({ env, logger, dbState, answerQuestion, store, listDocuments: listApprovedDocuments, admin, meta, prewritten, metrics, transcriber })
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
