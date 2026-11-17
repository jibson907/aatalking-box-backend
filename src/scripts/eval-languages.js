// Language evaluation (Phase 8): asks the same questions in English, Pidgin, Hausa, Yoruba and Igbo through the
// real pipeline (scope guard → retrieval → English answer → guard → translation → check) and reports, per language,
// whether the language was detected, the answer came in it, and the sources match the English answer.
// With --samples <file> it also writes the answers to a Markdown file for native-speaker review.
//
//   npm run eval:languages [-- --samples docs/translation-samples.md]
//
// Read-only (nothing is stored). Prints no secrets. Uses about 4 Gemini calls per question.

import { writeFileSync } from 'node:fs'
import mongoose from 'mongoose'
import { parseEnv, redactUri } from '../config/env.js'
import { applyDnsServers } from '../config/db.js'
import { createGemini, geminiOptions } from '../services/ai/gemini.js'
import { createRetriever } from '../services/knowledge/retrieve.js'
import { createAnswerer } from '../services/ai/answer.js'

// The same two questions in each language (written for this test; native-speaker review welcome).
const QUESTIONS = {
  en: ['Will Atiku restore fuel subsidy?', 'What will Atiku do for police pensions?'],
  pcm: ['Atiku go bring back fuel subsidy?', 'Wetin Atiku go do for police pension?'],
  ha: ['Atiku zai dawo da tallafin man fetur?', 'Me Atiku zai yi game da fanshon ’yan sanda?'],
  yo: ['Ṣé Atiku máa dá owó ìrànlọ́wọ́ epo padà?', 'Kí ni Atiku máa ṣe fún owó ifẹ̀yìntì àwọn ọlọ́pàá?'],
  ig: ['Atiku ọ ga-eweghachi enyemaka mmanụ ụgbọala?', 'Gịnị ka Atiku ga-eme maka ụgwọ ezumike nka ndị uwe ojii?'],
}

const env = parseEnv()
if (!env.MONGODB_URI || !env.GEMINI_API_KEY) {
  console.error('MONGODB_URI and GEMINI_API_KEY are required in backend/.env')
  process.exit(1)
}
applyDnsServers(env.DNS_SERVERS)
const gemini = createGemini(geminiOptions(env))
const retrieve = createRetriever({
  isDbConnected: () => true, embedModel: gemini.embedModel, limit: env.RETRIEVAL_TOP_K, minSimilarity: env.RETRIEVAL_MIN_SIMILARITY, margin: env.RETRIEVAL_MARGIN,
  embedQuery: async (q) => (await gemini.embed([q], { taskType: 'RETRIEVAL_QUERY' }))[0],
})
const issues = []
const answer = createAnswerer({ gemini, retrieve, logger: { warn: (o, m) => issues.push(`${m} ${JSON.stringify(o)}`), error: (o, m) => issues.push(`${m} ${JSON.stringify(o)}`) } })
const samplesFile = process.argv.includes('--samples') ? process.argv[process.argv.indexOf('--samples') + 1] : null

async function main() {
  await mongoose.connect(env.MONGODB_URI, { dbName: env.MONGODB_DB_NAME, serverSelectionTimeoutMS: 15000 })
  const english = []
  const rows = []
  let failures = 0
  try {
    for (const [lang, qs] of Object.entries(QUESTIONS)) {
      for (const [i, q] of qs.entries()) {
        issues.length = 0
        const t = Date.now()
        // The visitor left the selector on English: the language must be detected from the question.
        const r = await answer({ question: q, language: 'en' })
        const ms = Date.now() - t
        // The model picks which of the retrieved statements to cite, so the set varies between runs even in
        // English; the answer must share at least one source with the English answer to the same question.
        const sources = r.sources.map((s) => `${s.title}|${s.publicationDate}`)
        if (lang === 'en') english[i] = sources
        const checks = { language: r.language === lang, grounded: r.grounded, sharesSource: lang === 'en' || sources.some((s) => english[i]?.includes(s)) }
        const ok = Object.values(checks).every(Boolean)
        if (!ok) failures++
        rows.push({ lang, q, r, ms, checks })
        console.log(`${ok ? 'PASS' : 'FAIL'} [${lang}] ${q}  (${ms} ms; answer in ${r.language}; ${r.sources.length} sources${checks.sharesSource ? '' : ', no source in common with English'})`)
        if (!ok || process.argv.includes('--verbose')) console.log(`     ${r.answer}\n     ${issues.join('\n     ')}`)
      }
    }
  } finally {
    await mongoose.disconnect()
  }
  const avg = (l) => Math.round(rows.filter((x) => x.lang === l).reduce((s, x) => s + x.ms, 0) / rows.filter((x) => x.lang === l).length)
  console.log(`\nAverage time: ${Object.keys(QUESTIONS).map((l) => `${l} ${avg(l)} ms`).join(', ')}`)
  console.log(failures ? `${failures} question(s) failed` : 'All questions passed')

  if (samplesFile) {
    const md = [
      '# Answer samples for native-speaker review (Phase 8)',
      '',
      `Generated ${new Date().toISOString().slice(0, 10)} by \`npm run eval:languages -- --samples\`. Each answer was written and checked in English, then translated by AI; the first sentence is the fixed source note (also awaiting review in docs/translation-review.md).`,
      '',
      'For each answer, please note: is it correct and natural? Does it say exactly the same as the English (no promise made stronger or weaker, no detail added or lost)? Suggested wording.',
      '',
      ...rows.flatMap(({ lang, q, r }) => [`## ${lang}: ${q}`, '', `> ${r.answer}`, '', `Language returned: ${r.language}. Sources: ${r.sources.map((s) => `${s.label}, ${s.publicationDate}`).join('; ')}`, '', 'Reviewer notes:', '', '']),
    ].join('\n')
    writeFileSync(samplesFile, md, 'utf8')
    console.log(`Samples written to ${samplesFile}`)
  }
  if (failures) process.exitCode = 1
}

main().catch((err) => {
  console.error(`FAILED: ${redactUri(err.message)}`)
  process.exit(1)
})
