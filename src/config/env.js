import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

// Load backend/.env with Node's built-in loader (no dotenv package). Variables already set in the
// environment (for example on Render) win over the file. Tests pass their own values instead.
const envFile = fileURLToPath(new URL('../../.env', import.meta.url))
if (process.env.NODE_ENV !== 'test' && existsSync(envFile)) process.loadEnvFile(envFile)

const csv = (value) =>
  String(value ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean)

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    MONGODB_URI: z
      .string()
      .regex(/^mongodb(\+srv)?:\/\//, 'must start with mongodb:// or mongodb+srv://')
      .optional(),
    MONGODB_DB_NAME: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,38}$/, 'letters, digits, _ and - only')
      .default('aa_talking_box'),
    FRONTEND_URL: z.string().default('http://localhost:5173').transform(csv),
    TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(1),
    RATE_LIMIT_GLOBAL_PER_MIN: z.coerce.number().int().min(1).max(10000).default(120),
    // Gemini (Phase 5). Models were chosen by a live test on 2026-11-15 (gemini-3.8-flash timed out; 2.5 is closed to new users).
    GEMINI_API_KEY: z.string().min(20).optional(),
    GEMINI_MODEL: z.string().regex(/^[a-z0-9.-]+$/).default('gemini-3.5-flash'),
    GEMINI_GUARD_MODEL: z.string().regex(/^[a-z0-9.-]+$/).default('gemini-3.5-flash-lite'),
    GEMINI_FALLBACK_MODEL: z.string().regex(/^[a-z0-9.-]*$/).default('gemini-3.5-flash-lite'), // used when the main model's quota is used up; empty = off
    GEMINI_TIMEOUT_MS: z.coerce.number().int().min(2000).max(120000).default(12000), // then the fallback model (Phase 14)
    GEMINI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(100).max(8192).default(2048), // includes the model's thinking
    GEMINI_TEMPERATURE: z.coerce.number().min(0).max(1).default(0.2),
    GEMINI_THINKING_LEVEL: z.enum(['minimal', 'low', 'medium', 'high']).default('low'),
    // Phase 8: model that translates checked English answers; empty = the answer model (best quality, about 4 s;
    // gemini-3.5-flash-lite is about 2 s but leaves more English words).
    GEMINI_TRANSLATE_MODEL: z.string().regex(/^[a-z0-9.-]*$/).default(''),
    // Retrieval (Phase 7): embeddings model and the similarity below which an item is not considered relevant.
    GEMINI_EMBED_MODEL: z.string().regex(/^[a-z0-9.-]+$/).default('gemini-embedding-2'),
    GEMINI_EMBED_DIMENSIONS: z.coerce.number().int().refine((n) => [768, 1536, 3072].includes(n), '768, 1536 or 3072').default(768),
    RETRIEVAL_MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(0.66), // calibrated for gemini-embedding-2 on 2026-11-16
    RETRIEVAL_MARGIN: z.coerce.number().min(0).max(1).default(0.06), // meaning matches must be within this of the best one
    RETRIEVAL_TOP_K: z.coerce.number().int().min(1).max(10).default(6),
    RATE_LIMIT_CHAT_PER_MIN: z.coerce.number().int().min(1).max(1000).default(15),
    RATE_LIMIT_CHAT_PER_DAY: z.coerce.number().int().min(1).max(100000).default(200),
    RATE_LIMIT_CHAT_SESSION_PER_MIN: z.coerce.number().int().min(1).max(1000).default(10),
    // Retention. Conversations: 10 days (owner decision 2026-11-15). Audit log: 365 days (proposed). Records get an expiresAt date and a TTL index deletes them.
    RETENTION_CONVERSATION_DAYS: z.coerce.number().int().min(1).max(3650).default(10),
    RETENTION_AUDIT_DAYS: z.coerce.number().int().min(30).max(3650).default(365),
    STORE_MESSAGES: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
    // Phase 12: admin sessions. The secret signs the session cookie (at least 32 random characters).
    ADMIN_SESSION_SECRET: z.string().min(32, 'at least 32 characters').optional(),
    ADMIN_SESSION_HOURS: z.coerce.number().min(0.5).max(24).default(4),
    ADMIN_LOGIN_PER_15MIN: z.coerce.number().int().min(1).max(10000).default(10), // sign-in attempts per IP
    ADMIN_UPLOAD_MAX_MB: z.coerce.number().int().min(1).max(50).default(20),
    // Phase 13: Messenger / Instagram replies (docs/meta-integration.md). OFF unless META_ENABLED=true.
    // WhatsApp is not supported: its Business Messaging Policy prohibits use by political candidates and campaigns.
    META_ENABLED: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
    META_APP_SECRET: z.string().min(16).optional(), // verifies X-Hub-Signature-256 on every webhook call
    META_VERIFY_TOKEN: z.string().min(16).optional(), // chosen by us; typed into the App Dashboard webhook settings
    META_PAGE_ACCESS_TOKEN: z.string().min(20).optional(), // Page token with pages_messaging (and Instagram messaging)
    META_GRAPH_VERSION: z.string().regex(/^v\d{2,3}\.\d$/, 'e.g. v24.0').optional(), // the version shown in the App Dashboard
    META_REPLIES_PER_MIN: z.coerce.number().int().min(1).max(100).default(6), // per person
    // Optional DNS servers for the mongodb+srv lookup, for machines whose default resolver refuses SRV queries.
    DNS_SERVERS: z
      .string()
      .optional()
      .transform(csv)
      .pipe(z.array(z.string().regex(/^[0-9a-fA-F:.]+$/, 'IP addresses only')).max(4)),
  })
  .superRefine((env, ctx) => {
    // Turning Meta on without its secrets would accept unsigned webhooks: refused in every environment.
    if (env.META_ENABLED) {
      for (const k of ['META_APP_SECRET', 'META_VERIFY_TOKEN', 'META_PAGE_ACCESS_TOKEN', 'META_GRAPH_VERSION']) {
        if (!env[k]) ctx.addIssue({ code: 'custom', path: [k], message: 'required when META_ENABLED=true' })
      }
    }
    if (env.NODE_ENV !== 'production') return
    // Refuse to start in production with a missing or unsafe configuration.
    if (!env.MONGODB_URI) ctx.addIssue({ code: 'custom', path: ['MONGODB_URI'], message: 'required in production' })
    if (!env.GEMINI_API_KEY) ctx.addIssue({ code: 'custom', path: ['GEMINI_API_KEY'], message: 'required in production' })
    if (!env.ADMIN_SESSION_SECRET) ctx.addIssue({ code: 'custom', path: ['ADMIN_SESSION_SECRET'], message: 'required in production' })
    if (env.FRONTEND_URL.length === 0) ctx.addIssue({ code: 'custom', path: ['FRONTEND_URL'], message: 'required in production' })
    for (const origin of env.FRONTEND_URL) {
      if (origin === '*' || !origin.startsWith('https://')) {
        ctx.addIssue({ code: 'custom', path: ['FRONTEND_URL'], message: `production origins must be https:// (got ${origin})` })
      }
    }
  })

/** Parses and checks configuration. Throws a readable error that never contains secret values. */
export function parseEnv(source = process.env) {
  const result = schema.safeParse(source)
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
    throw new Error(`Invalid backend configuration:\n${lines.join('\n')}`)
  }
  return Object.freeze(result.data)
}

/** Hides the user name and password in a MongoDB connection string or error message. */
export const redactUri = (text) => String(text ?? '').replace(/(mongodb(?:\+srv)?:\/\/)[^@/\s]+@/gi, '$1***@')
