// Runs in a SEPARATE process (security-plan: "extraction in a separate process"), started by storage.js with a
// memory cap and a time limit. Reads one uploaded file and prints its text page by page as JSON on stdout.
// It never executes anything from the file; a crash or hang here cannot take the API down.
//
//   node extract-worker.js <file> <pdf|text|html>

import { readFileSync } from 'node:fs'

const [file, kind] = process.argv.slice(2)

async function main() {
  const buf = readFileSync(file)
  let pages
  if (kind === 'pdf') {
    const { extractText, getDocumentProxy } = await import('unpdf')
    const pdf = await getDocumentProxy(new Uint8Array(buf))
    pages = (await extractText(pdf, { mergePages: false })).text
  } else if (kind === 'html') {
    pages = [buf.toString('utf8').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ')]
  } else {
    pages = [buf.toString('utf8')]
  }
  process.stdout.write(JSON.stringify({ pages }))
}

main().catch((err) => {
  process.stderr.write(String(err?.message ?? err).slice(0, 300))
  process.exit(1)
})
