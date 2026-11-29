// Uploaded originals and their extracted text (Phase 12), kept in MongoDB GridFS (bucket "originals"):
// the API's own disk is temporary on hosts such as Render, and the originals must survive every deploy.
// Each upload stores two files: the original exactly as uploaded, and "<sha256>.pages.json" (text per page).

import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import mongoose from 'mongoose'
import { sha256 } from './pipeline.js'

const WORKER = fileURLToPath(new URL('./extract-worker.js', import.meta.url))

export const UPLOAD_TYPES = {
  'application/pdf': { kind: 'pdf', ext: 'pdf' },
  'text/plain': { kind: 'text', ext: 'txt' },
  'text/html': { kind: 'html', ext: 'html' },
}

/** The bytes must match the declared type: a PDF starts with "%PDF-"; text must be valid UTF-8 without NUL bytes. */
export function checkFileType(buf, contentType) {
  const type = UPLOAD_TYPES[contentType]
  if (!type) return 'Only PDF, plain text or HTML files can be uploaded.'
  if (!buf?.length) return 'The file is empty.'
  if (type.kind === 'pdf') return buf.subarray(0, 5).toString('latin1') === '%PDF-' ? null : 'This file is not a PDF.'
  if (buf.includes(0)) return 'This file is not plain text.'
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    return 'The text must be UTF-8.'
  }
  return null
}

/** Text per page, extracted in a separate process with a memory cap and a time limit. */
export async function extractPages(buf, kind, { timeoutMs = 60_000, memoryMb = 256 } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'aa-extract-'))
  const file = join(dir, `upload.${kind}`)
  try {
    await writeFile(file, buf)
    const stdout = await new Promise((resolve, reject) => {
      execFile(process.execPath, [`--max-old-space-size=${memoryMb}`, WORKER, file, kind], { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, out, errOut) => {
        if (err) reject(new Error(err.killed ? 'Text extraction took too long.' : `Text extraction failed: ${String(errOut || err.message).slice(0, 200)}`))
        else resolve(out)
      })
    })
    const pages = JSON.parse(stdout).pages
    if (!Array.isArray(pages)) throw new Error('Text extraction returned no pages.')
    return pages.map((p) => String(p ?? ''))
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'originals' })

async function put(name, buf, metadata) {
  return new Promise((resolve, reject) => {
    const stream = bucket().openUploadStream(name, { metadata })
    stream.once('finish', () => resolve(stream.id))
    stream.once('error', reject)
    stream.end(buf)
  })
}

async function get(id) {
  const chunks = []
  for await (const c of bucket().openDownloadStream(new mongoose.Types.ObjectId(String(id)))) chunks.push(c)
  return Buffer.concat(chunks)
}

/** Stores an original and its pages; returns references for the Manifesto record. */
export async function storeOriginal({ buf, contentType, filename, pages, uploadedBy }) {
  const digest = sha256(buf)
  const meta = { sha256: digest, contentType, uploadedBy: String(uploadedBy) }
  const fileId = await put(filename, buf, { ...meta, kind: 'original' })
  const pagesId = await put(`${digest}.pages.json`, Buffer.from(JSON.stringify(pages)), { ...meta, kind: 'pages' })
  return { sha256: digest, archiveReference: `gridfs:originals/${fileId}`, pagesReference: `gridfs:originals/${pagesId}` }
}

const idOf = (ref) => String(ref ?? '').replace(/^gridfs:originals\//, '')
export const readOriginal = (ref) => get(idOf(ref))
export const readPages = async (ref) => JSON.parse((await get(idOf(ref))).toString('utf8'))
