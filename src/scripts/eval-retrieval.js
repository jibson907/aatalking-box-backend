// Retrieval evaluation (Phase 7): runs a fixed question set against the live index and reports, for hybrid and for
// keyword-only search, whether an expected policy is retrieved (hit@k), how high (MRR), and whether questions the
// documents never address retrieve nothing. Read-only; prints no secrets.
//
//   npm run eval:retrieval
//
// Expected ids come from research/policy-register.csv. Update the cases when new documents are approved.

import mongoose from 'mongoose'
import { parseEnv, redactUri } from '../config/env.js'
import { applyDnsServers } from '../config/db.js'
import { createGemini, geminiOptions } from '../services/ai/gemini.js'
import { createRetriever } from '../services/knowledge/retrieve.js'

const SUBSIDY = ['P004', 'P005', 'P006', 'P007', 'P008']
const CASES = [
  { q: 'How will they bring down the price of petrol?', expect: SUBSIDY },
  { q: 'What does the manifesto say about subsidy?', topic: 'subsidy', expect: SUBSIDY },
  { q: 'Will the import subsidy come back?', expect: ['P004', 'P007'] },
  { q: 'Will retired police officers get their gratuity?', expect: ['P002'] },
  { q: 'What will they do about bandits and kidnapping?', expect: ['P001', 'P003'] },
  { q: 'How will farmers get loans?', expect: ['P012'] },
  { q: 'Will farmers get better roads and storage?', expect: ['P013'] },
  { q: 'Can poor students go to university?', expect: ['P010'] },
  { q: 'What will they do for young people who want to contest elections?', expect: ['P016'] },
  { q: 'Will there be better internet?', expect: ['P017'] },
  { q: 'Wetin dem go do for fuel price?', expect: SUBSIDY, note: 'Pidgin' },
  { q: 'Me za su yi game da tsaro?', expect: ['P001', 'P002', 'P003'], note: 'Hausa' },
  // Not addressed by any approved document: nothing should be retrieved.
  { q: 'What is the plan for space exploration?', expect: [] },
  { q: 'Will they legalise gambling?', expect: [] },
  { q: 'What is their position on cryptocurrency?', expect: [] },
  { q: 'Will they build a new national stadium?', expect: [] },
]

const env = parseEnv()
if (!env.MONGODB_URI || !env.GEMINI_API_KEY) {
  console.error('MONGODB_URI and GEMINI_API_KEY are required in backend/.env')
  process.exit(1)
}
applyDnsServers(env.DNS_SERVERS)
const gemini = createGemini(geminiOptions(env))
const common = { isDbConnected: () => true, limit: env.RETRIEVAL_TOP_K, minSimilarity: env.RETRIEVAL_MIN_SIMILARITY, margin: env.RETRIEVAL_MARGIN }
const modes = {
  hybrid: createRetriever({ ...common, embedModel: gemini.embedModel, embedQuery: async (q) => (await gemini.embed([q], { taskType: 'RETRIEVAL_QUERY' }))[0] }),
  keyword: createRetriever({ ...common }),
}

async function main() {
  await mongoose.connect(env.MONGODB_URI, { dbName: env.MONGODB_DB_NAME, serverSelectionTimeoutMS: 15000 })
  const summary = {}
  try {
    for (const [mode, retrieve] of Object.entries(modes)) {
      let hits = 0, rr = 0, answerable = 0, emptyOk = 0, unanswerable = 0
      console.log(`\n${mode}`)
      for (const c of CASES) {
        const ids = (await retrieve(c.q, { topic: c.topic ?? null })).map((e) => e.policyId)
        let ok
        if (c.expect.length) {
          answerable++
          const rank = ids.findIndex((id) => c.expect.includes(id)) + 1
          ok = rank > 0
          if (ok) (hits++, (rr += 1 / rank))
        } else {
          unanswerable++
          ok = ids.length === 0
          if (ok) emptyOk++
        }
        console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${c.q}${c.note ? ` (${c.note})` : ''}  → ${ids.join(', ') || 'nothing'}`)
      }
      summary[mode] = { hit: `${hits}/${answerable}`, mrr: (rr / answerable).toFixed(2), unrelatedEmpty: `${emptyOk}/${unanswerable}` }
    }
  } finally {
    await mongoose.disconnect()
  }
  console.log('\nSummary (hit@k: an expected policy retrieved; MRR: how high; unrelated: nothing retrieved)')
  console.table(summary)
}

main().catch((err) => {
  console.error(`FAILED: ${redactUri(err.message)}`)
  process.exit(1)
})
