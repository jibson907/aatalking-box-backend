import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { hashPassword, verifyPassword, passwordProblem, temporaryPassword, createSessionToken, readSessionToken, sameSecret } from '../src/lib/auth.js'
import { checkFileType } from '../src/services/knowledge/storage.js'
import { parseEnv } from '../src/config/env.js'

describe('admin authentication helpers (Phase 12)', () => {
  test('passwords: scrypt hash with a random salt; only the right password verifies', async () => {
    const a = await hashPassword('Correct-horse-42')
    const b = await hashPassword('Correct-horse-42')
    assert.match(a, /^scrypt\$32768\$8\$1\$/)
    assert.notEqual(a, b)
    assert.equal(await verifyPassword('Correct-horse-42', a), true)
    assert.equal(await verifyPassword('correct-horse-42', a), false)
    assert.equal(await verifyPassword('anything', '!no-password-set'), false)
  })

  test('password rules', () => {
    assert.match(passwordProblem('short1'), /12 characters/)
    assert.match(passwordProblem('onlyletterslong'), /Mix/)
    assert.match(passwordProblem('jibrin-secret-99', 'jibrin@example.org'), /e-mail name/)
    assert.equal(passwordProblem('A-much-better-pass-42', 'someone@example.org'), null)
    const t = temporaryPassword()
    assert.equal(passwordProblem(t), null)
    assert.notEqual(t, temporaryPassword())
  })

  test('session tokens: signed, expire, and cannot be altered', () => {
    const secret = 's'.repeat(40)
    const token = createSessionToken({ secret, userId: 'u1', tokenVersion: 3, ttlMs: 1000, now: 0 })
    assert.deepEqual(Object.keys(readSessionToken({ secret, token, now: 500 })).sort(), ['csrf', 'exp', 'tv', 'uid'])
    assert.equal(readSessionToken({ secret, token, now: 1001 }), null)
    assert.equal(readSessionToken({ secret: 'x'.repeat(40), token, now: 500 }), null)
    const [v, body, sig] = token.split('.')
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), uid: 'admin' })).toString('base64url')
    assert.equal(readSessionToken({ secret, token: `${v}.${forged}.${sig}`, now: 500 }), null)
    const renewed = createSessionToken({ secret, userId: 'u1', tokenVersion: 3, ttlMs: 1000, csrf: 'keep-me', now: 0 })
    assert.equal(readSessionToken({ secret, token: renewed, now: 1 }).csrf, 'keep-me')
    assert.equal(sameSecret('abc', 'abc'), true)
    assert.equal(sameSecret('', ''), false)
    assert.equal(sameSecret('abc', 'abd'), false)
  })

  test('uploads: the bytes must match the declared type', () => {
    assert.equal(checkFileType(Buffer.from('%PDF-1.7\n...'), 'application/pdf'), null)
    assert.match(checkFileType(Buffer.from('<html>'), 'application/pdf'), /not a PDF/)
    assert.match(checkFileType(Buffer.from([0x68, 0x00, 0x69]), 'text/plain'), /not plain text/)
    assert.match(checkFileType(Buffer.from([0xff, 0xfe, 0x41]), 'text/plain'), /UTF-8/)
    assert.match(checkFileType(Buffer.from('x'), 'application/zip'), /Only PDF/)
  })

  test('production refuses to start without an admin session secret', () => {
    const prod = { NODE_ENV: 'production', MONGODB_URI: 'mongodb://x', GEMINI_API_KEY: 'k'.repeat(30), FRONTEND_URL: 'https://example.org' }
    assert.throws(() => parseEnv(prod), /ADMIN_SESSION_SECRET/)
    assert.doesNotThrow(() => parseEnv({ ...prod, ADMIN_SESSION_SECRET: 'z'.repeat(40) }))
  })
})
