// Archives official X posts (and X long-form articles) exactly as published, for the source register.
// Usage: node backend/research/tools/capture-x.mjs <outDir> <sourceId:handle:statusId> [...]
// Reads the public post through the read-only api.fxtwitter.com mirror (X itself requires a login), records the
// account's verification flag, the posting date, the original x.com URL and the retrieval date, writes the exact text
// to <outDir>/<sourceId>-<handle>-<statusId>.txt and prints its SHA-256. Nothing is summarised or edited.
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [outDir, ...specs] = process.argv.slice(2)
mkdirSync(outDir, { recursive: true })
const retrieved = new Date().toISOString().slice(0, 10)

for (const spec of specs) {
  const [sourceId, handle, id] = spec.split(':')
  const res = await fetch(`https://api.fxtwitter.com/${handle}/status/${id}`, { signal: AbortSignal.timeout(30000) })
  const { tweet: t } = await res.json()
  if (!t) {
    console.log(`${sourceId}\tFAILED\t${res.status}`)
    continue
  }
  const article = t.article
  const body = article ? [article.title, '', ...(article.content?.blocks ?? []).map((b) => b.text)].join('\n') : t.text
  const header = [
    `source id: ${sourceId}`,
    `account: @${t.author.screen_name} (${t.author.name}); verified: ${t.author.verification?.verified ?? 'unknown'}`,
    `posted: ${new Date(t.created_at).toISOString()}`,
    `original: https://x.com/${t.author.screen_name}/status/${id}${article ? ` (X article: ${article.title})` : ''}`,
    `retrieved: ${retrieved} via api.fxtwitter.com (read-only public mirror)`,
    '---',
  ].join('\n')
  const text = `${header}\n${body.trim()}\n`
  const file = join(outDir, `${sourceId}-${t.author.screen_name}-${id}.txt`)
  writeFileSync(file, text, 'utf8')
  const sha = createHash('sha256').update(text, 'utf8').digest('hex')
  console.log(`${sourceId}\t${new Date(t.created_at).toISOString().slice(0, 10)}\t${t.author.verification?.verified}\t${sha}\t${body.length} chars\t${file}`)
}
