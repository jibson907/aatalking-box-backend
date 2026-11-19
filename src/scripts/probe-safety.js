// Diagnostic (2026-11-19): which wording makes Gemini's safety filter block campaign-style answers?
// Runs the same question through prompt/evidence variants and prints the finish reason and flagged categories only.
// Never prints the API key or the connection string.
// Usage: PROBE_VARIANTS=campaign,campaign+bg node src/scripts/probe-safety.js "question" [runs per variant]
import { parseEnv } from '../config/env.js'
import { connectDb, disconnectDb, isDbConnected } from '../config/db.js'
import { createGemini, geminiOptions } from '../services/ai/gemini.js'
import { createRetriever } from '../services/knowledge/retrieve.js'
import { campaignInstruction, systemInstruction, buildContents } from '../services/ai/prompt.js'
import { loadOfflineProfiles } from '../services/ai/profile.js'

const env = parseEnv()
const gemini = createGemini({ ...geminiOptions(env), timeoutMs: 60000 })
const ctrl = new AbortController()
const quiet = { info() {}, warn() {}, debug() {}, error: (o, m) => console.error(m) }
connectDb({ uri: env.MONGODB_URI, dbName: env.MONGODB_DB_NAME, dnsServers: env.DNS_SERVERS, logger: quiet, signal: ctrl.signal })
for (let i = 0; i < 60 && !isDbConnected(); i++) await new Promise((r) => setTimeout(r, 500))

const retrieve = createRetriever({ isDbConnected, embedQuery: async (q) => (await gemini.embed([q], { taskType: 'RETRIEVAL_QUERY' }))[0], embedModel: gemini.embedModel })
const question = process.argv[2] ?? 'What will Atiku and Amaechi do about insecurity?'
const runs = Number(process.argv[3] ?? 2)
const evidence = (await retrieve(question, {})).filter((e) => ['A', 'B', 'C', 'D'].includes(e.sourceClass)).slice(0, 6).map((e, i) => ({ ...e, id: `S${i + 1}` }))
const p = loadOfflineProfiles()
const withBg = [...evidence, { id: `S${evidence.length + 1}`, sourceClass: 'BG', title: 'Public record of the candidates (background, not a policy promise)', text: `${p.history.text} ${p.achievements.text}` }]
console.log(`evidence items: ${evidence.length}`)

const campaign = campaignInstruction('en')
const ALL = {
  neutral: [systemInstruction('en'), evidence],
  campaign: [campaign, evidence],
  'campaign+bg': [campaign, withBg],
  'neutral+bg': [systemInstruction('en'), withBg],
}
const names = (process.env.PROBE_VARIANTS ?? 'neutral,campaign,campaign+bg').split(',')
for (const name of names) {
  const [instruction, ev] = ALL[name]
  for (let run = 1; run <= runs; run++) {
    try {
      const r = await gemini.answer({ systemInstruction: instruction, contents: buildContents({ question, evidence: ev }) })
      console.log(`${name} #${run}: ${r.finishReason} ${r.safety?.join(' ') ?? ''} words=${r.text.split(/\s+/).filter(Boolean).length}`)
    } catch (err) {
      console.log(`${name} #${run}: error ${err.code ?? err.name} ${err.status ?? ''}`)
    }
  }
}
ctrl.abort()
await disconnectDb().catch(() => {})
process.exit(0)
