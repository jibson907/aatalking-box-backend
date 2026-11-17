// Admin authentication helpers (Phase 12). Node's built-in crypto only (no extra dependencies).
//
// Passwords: scrypt (N=2^15, r=8, p=1, 64-byte key, 16-byte salt), stored as "scrypt$N$r$p$salt$hash".
// Sessions: a signed cookie "v1.<payload>.<hmac>" holding { uid, tv, exp, csrf }. The account's tokenVersion
// (tv) is checked on every request, so deactivating an account or "sign out everywhere" takes effect at once.

import { randomBytes, scrypt as scryptCb, timingSafeEqual, createHmac } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(scryptCb)
const N = 2 ** 15, R = 8, P = 1, KEYLEN = 64
const MAXMEM = 64 * 1024 * 1024

export async function hashPassword(password) {
  const salt = randomBytes(16)
  const key = await scrypt(password, salt, KEYLEN, { N, r: R, p: P, maxmem: MAXMEM })
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`
}

export async function verifyPassword(password, stored) {
  const parts = String(stored ?? '').split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const [, n, r, p, salt, hash] = parts
  const expected = Buffer.from(hash, 'base64')
  const key = await scrypt(password, Buffer.from(salt, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: MAXMEM })
  return key.length === expected.length && timingSafeEqual(key, expected)
}

/** At least 12 characters, not only letters or only digits, and not containing the e-mail name. */
export function passwordProblem(password, email = '') {
  const p = String(password ?? '')
  if (p.length < 12) return 'Use at least 12 characters.'
  if (p.length > 200) return 'Use at most 200 characters.'
  if (/^[A-Za-z]+$/.test(p) || /^\d+$/.test(p)) return 'Mix letters with numbers or symbols.'
  const name = String(email).split('@')[0].toLowerCase()
  if (name.length >= 4 && p.toLowerCase().includes(name)) return 'Do not use your e-mail name in the password.'
  return null
}

/** A readable temporary password for new accounts and resets (shown once; must be changed at first login). */
export function temporaryPassword() {
  const words = randomBytes(12).toString('base64url')
  return `${words.slice(0, 4)}-${words.slice(4, 8)}-${words.slice(8, 12)}-${randomBytes(2).readUInt16BE(0) % 90 + 10}`
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const sign = (secret, data) => createHmac('sha256', secret).update(data).digest('base64url')

/** `csrf` keeps an existing session's CSRF token when the session is renewed; a new one is made otherwise. */
export function createSessionToken({ secret, userId, tokenVersion, ttlMs, csrf = randomBytes(18).toString('base64url'), now = Date.now() }) {
  const payload = b64({ uid: String(userId), tv: tokenVersion, exp: now + ttlMs, csrf })
  return `v1.${payload}.${sign(secret, `v1.${payload}`)}`
}

/** Returns the payload, or null when the token is malformed, tampered with or expired. */
export function readSessionToken({ secret, token, now = Date.now() }) {
  const parts = String(token ?? '').split('.')
  if (parts.length !== 3 || parts[0] !== 'v1') return null
  const expected = Buffer.from(sign(secret, `v1.${parts[1]}`))
  const given = Buffer.from(parts[2])
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    return typeof payload.exp === 'number' && payload.exp > now ? payload : null
  } catch {
    return null
  }
}

/** Constant-time string comparison (CSRF token). */
export function sameSecret(a, b) {
  const x = Buffer.from(String(a ?? ''))
  const y = Buffer.from(String(b ?? ''))
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y)
}
