// /api/admin (Phase 12): protected knowledge management. Not linked from the public page.
//
// Security (docs/security-plan.md): scrypt passwords; account lockout after 5 failures (15 min) plus a per-IP
// login limit; session in an httpOnly, SameSite=Strict cookie limited to /api/admin, renewed while in use and
// ended after ADMIN_SESSION_HOURS; CSRF token required on every change; roles checked on every route;
// a temporary password must be changed before anything else; responses are never cached.

import express, { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { AdminUser } from '../models/index.js'
import { createSessionToken, readSessionToken, sameSecret, verifyPassword } from '../lib/auth.js'
import { sendError } from '../middleware/errors.js'
import { AdminError, ADMIN_CHOICES } from '../services/admin/knowledge.js'

const COOKIE = 'aa_admin'
const LOCK_AFTER = 5
const LOCK_MS = 15 * 60_000
// Compared against when the e-mail is unknown, so a wrong e-mail takes as long as a wrong password.
const DUMMY_HASH = 'scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA==$' + 'A'.repeat(86) + '=='

const readCookie = (req) => {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === COOKIE) return decodeURIComponent(v.join('='))
  }
  return null
}

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).optional()
const url = z.string().url().regex(/^https?:\/\//).or(z.literal('')).optional()
const documentBody = z.object({
  title: z.string().trim().min(3).max(500),
  issuingOrganisation: z.string().trim().min(2).max(300),
  author: z.string().trim().max(300).optional(),
  publicationDate: ymd,
  originalUrl: url,
  documentType: z.enum(ADMIN_CHOICES.DOCUMENT_TYPES),
  channel: z.string().trim().max(300).optional(),
  sourceClass: z.enum(ADMIN_CHOICES.SOURCE_CLASSES),
  sourceCategory: z.enum(ADMIN_CHOICES.SOURCE_CATEGORIES).optional(),
  verificationBasis: z.string().trim().min(20, 'Describe how the document was verified (at least 20 characters, with links).').max(5000),
  supersedes: z.string().regex(/^[a-f0-9]{24}$/).optional(),
})
const sectionBody = z.object({
  sectionTitle: z.string().trim().min(3).max(500),
  extractedContent: z.string().trim().min(10).max(50_000),
  pageNumber: z.string().trim().max(20).optional().nullable(),
  locator: z.string().trim().max(100).optional().nullable(),
  category: z.enum(ADMIN_CHOICES.CATEGORIES),
  statementType: z.enum(['official_commitment', 'proposal', 'campaign_statement']).optional(),
  commitmentType: z.enum(ADMIN_CHOICES.COMMITMENT_TYPES),
  notSpecified: z.string().trim().max(1000).optional(),
  checkedAgainstOriginal: z.boolean().optional(),
  correctionNote: z.string().trim().max(1000).optional(),
})
const id = z.string().regex(/^[a-f0-9]{24}$/, 'not a valid id')

export function adminRouter({ env, knowledge, users, stats = null }) {
  const router = Router()
  const secret = env.ADMIN_SESSION_SECRET
  const ttlMs = env.ADMIN_SESSION_HOURS * 3600_000
  const secure = env.NODE_ENV === 'production'

  const setCookie = (res, token) =>
    res.append('Set-Cookie', `${COOKIE}=${encodeURIComponent(token)}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${Math.round(ttlMs / 1000)}${secure ? '; Secure' : ''}`)
  const clearCookie = (res) => res.append('Set-Cookie', `${COOKIE}=; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`)
  const startSession = (res, user) => {
    const token = createSessionToken({ secret, userId: user._id, tokenVersion: user.tokenVersion, ttlMs })
    setCookie(res, token)
    return readSessionToken({ secret, token }).csrf
  }

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    res.set('X-Robots-Tag', 'noindex, nofollow')
    if (!secret) return sendError(res, 503, 'ADMIN_UNAVAILABLE', 'The admin area is not configured (ADMIN_SESSION_SECRET).')
    next()
  })
  router.use(express.json({ limit: '200kb', strict: true }))

  /** Wraps a handler: service errors become the standard error envelope. */
  const h = (fn) => async (req, res, next) => {
    try {
      await fn(req, res, next)
    } catch (err) {
      if (err instanceof AdminError) return sendError(res, err.status, err.code, err.message)
      if (err?.name === 'ValidationError') return sendError(res, 400, 'VALIDATION_ERROR', Object.values(err.errors ?? {}).map((e) => e.message).join(' ') || 'Not valid.')
      next(err)
    }
  }

  /* ---------------------------------------------------------------- authentication */

  router.post(
    '/auth/login',
    rateLimit({
      windowMs: 15 * 60_000, limit: env.ADMIN_LOGIN_PER_15MIN, standardHeaders: 'draft-8', legacyHeaders: false,
      handler: (req, res) => sendError(res, 429, 'RATE_LIMITED', 'Too many sign-in attempts. Please wait 15 minutes.'),
    }),
    h(async (req, res) => {
      const { email, password } = z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().max(200) }).parse(req.body ?? {})
      const user = await AdminUser.findOne({ email }).select('+passwordHash')
      const now = Date.now()
      if (user?.lockedUntil && user.lockedUntil.getTime() > now) {
        return sendError(res, 423, 'LOCKED', 'Too many failed attempts. This account is locked for 15 minutes.')
      }
      const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH)
      if (!user || !ok || !user.active) {
        if (user) {
          user.failedLoginCount += 1
          if (user.failedLoginCount >= LOCK_AFTER) (user.lockedUntil = new Date(now + LOCK_MS)), (user.failedLoginCount = 0)
          await user.save()
        }
        return sendError(res, 401, 'INVALID_LOGIN', 'The e-mail or password is not correct.')
      }
      user.set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() })
      await user.save()
      const csrfToken = startSession(res, user)
      res.json({ ok: true, data: { user: users.publicUser(user), csrfToken } })
    }),
  )

  // Everything below needs a valid session.
  router.use(
    h(async (req, res, next) => {
      const payload = readSessionToken({ secret, token: readCookie(req) })
      const user = payload && (await AdminUser.findById(payload.uid))
      if (!user || !user.active || user.tokenVersion !== payload.tv) {
        clearCookie(res)
        return sendError(res, 401, 'UNAUTHENTICATED', 'Please sign in.')
      }
      // Changes need the CSRF token that only this site's pages can read (from /auth/me or the login response).
      if (!['GET', 'HEAD'].includes(req.method) && !sameSecret(req.get('X-CSRF-Token'), payload.csrf)) {
        return sendError(res, 403, 'CSRF', 'The page is out of date. Please reload it and try again.')
      }
      // Sliding session: renewed (same CSRF token) once half its time has passed.
      if (payload.exp - Date.now() < ttlMs / 2) {
        setCookie(res, createSessionToken({ secret, userId: user._id, tokenVersion: user.tokenVersion, ttlMs, csrf: payload.csrf }))
      }
      req.admin = user
      req.csrf = payload.csrf
      // A temporary password must be changed before anything else.
      if (user.mustChangePassword && !['/auth/me', '/auth/password', '/auth/logout'].includes(req.path)) {
        return sendError(res, 403, 'PASSWORD_CHANGE_REQUIRED', 'Please choose a new password first.')
      }
      next()
    }),
  )

  const role = (...roles) => (req, res, next) =>
    roles.includes(req.admin.role) ? next() : sendError(res, 403, 'FORBIDDEN', 'Your role does not allow this.')
  const EDIT = role('editor', 'reviewer', 'super_admin')
  const REVIEW = role('reviewer', 'super_admin')
  const SUPER = role('super_admin')

  router.get('/auth/me', (req, res) => res.json({ ok: true, data: { user: users.publicUser(req.admin), csrfToken: req.csrf, choices: ADMIN_CHOICES } }))
  router.post('/auth/logout', h(async (req, res) => {
    req.admin.tokenVersion += 1 // ends this session everywhere it was copied
    await req.admin.save()
    clearCookie(res)
    res.json({ ok: true, data: {} })
  }))
  router.post('/auth/password', h(async (req, res) => {
    const { current, next } = z.object({ current: z.string().max(200), next: z.string().max(200) }).parse(req.body ?? {})
    const user = await users.changePassword({ id: req.admin._id, current, next })
    const csrfToken = startSession(res, user)
    res.json({ ok: true, data: { user: users.publicUser(user), csrfToken } })
  }))

  /* ---------------------------------------------------------------- knowledge */

  router.get('/status', EDIT, h(async (req, res) => res.json({ ok: true, data: await knowledge.status() })))
  router.get('/documents', EDIT, h(async (req, res) => {
    const status = z.enum(['draft', 'in_review', 'approved', 'rejected', 'archived']).optional().parse(req.query.status || undefined)
    res.json({ ok: true, data: await knowledge.listDocuments({ status }) })
  }))
  router.post('/documents', EDIT, h(async (req, res) => res.status(201).json({ ok: true, data: await knowledge.createDocument({ data: documentBody.parse(req.body ?? {}), adminId: req.admin._id }) })))
  router.get('/documents/:id', EDIT, h(async (req, res) => res.json({ ok: true, data: await knowledge.getDocument(id.parse(req.params.id)) })))
  router.patch('/documents/:id', EDIT, h(async (req, res) => {
    const data = documentBody.partial().omit({ supersedes: true }).parse(req.body ?? {})
    res.json({ ok: true, data: await knowledge.updateDocument({ id: id.parse(req.params.id), data, adminId: req.admin._id, role: req.admin.role }) })
  }))
  router.put(
    '/documents/:id/file',
    EDIT,
    express.raw({ type: ['application/pdf', 'text/plain', 'text/html'], limit: `${env.ADMIN_UPLOAD_MAX_MB}mb` }),
    h(async (req, res) => {
      const contentType = String(req.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
      if (!Buffer.isBuffer(req.body)) return sendError(res, 415, 'UNSUPPORTED_FILE', 'Only PDF, plain text or HTML files can be uploaded.')
      const filename = String(req.get('X-File-Name') ?? '').slice(0, 200)
      res.json({ ok: true, data: await knowledge.attachFile({ id: id.parse(req.params.id), buf: req.body, contentType, filename, adminId: req.admin._id }) })
    }),
  )
  router.get('/documents/:id/pages/:n', EDIT, h(async (req, res) => res.json({ ok: true, data: await knowledge.getPage(id.parse(req.params.id), Number(req.params.n)) })))
  router.post('/documents/:id/sections', EDIT, h(async (req, res) => res.status(201).json({ ok: true, data: await knowledge.addSection({ docId: id.parse(req.params.id), data: sectionBody.parse(req.body ?? {}), adminId: req.admin._id }) })))
  router.patch('/sections/:id', EDIT, h(async (req, res) => res.json({ ok: true, data: await knowledge.updateSection({ id: id.parse(req.params.id), data: sectionBody.partial().parse(req.body ?? {}), adminId: req.admin._id }) })))
  router.delete('/sections/:id', EDIT, h(async (req, res) => {
    await knowledge.deleteSection({ id: id.parse(req.params.id), adminId: req.admin._id })
    res.json({ ok: true, data: {} })
  }))
  router.post('/documents/:id/submit', EDIT, h(async (req, res) => {
    await knowledge.submit({ id: id.parse(req.params.id), adminId: req.admin._id })
    res.json({ ok: true, data: {} })
  }))
  const decisionBody = z.object({ extractionChecked: z.boolean().optional(), notes: z.string().trim().max(2000).optional() })
  router.post('/documents/:id/approve', REVIEW, h(async (req, res) => {
    const b = decisionBody.parse(req.body ?? {})
    res.json({ ok: true, data: await knowledge.decide({ id: id.parse(req.params.id), adminId: req.admin._id, decision: 'approve', ...b }) })
  }))
  router.post('/documents/:id/reject', REVIEW, h(async (req, res) => {
    const b = decisionBody.parse(req.body ?? {})
    res.json({ ok: true, data: await knowledge.decide({ id: id.parse(req.params.id), adminId: req.admin._id, decision: 'reject', ...b }) })
  }))
  router.post('/documents/:id/withdraw', REVIEW, h(async (req, res) => {
    const { notes } = decisionBody.parse(req.body ?? {})
    res.json({ ok: true, data: await knowledge.withdraw({ id: id.parse(req.params.id), adminId: req.admin._id, notes }) })
  }))
  router.post('/reindex', SUPER, h(async (req, res) => res.json({ ok: true, data: await knowledge.reindex() })))
  // Owner request 2026-11-19: how often each model answered and how fast (the /stats page).
  router.get('/stats', REVIEW, h(async (req, res) => {
    if (!stats) return res.json({ ok: true, data: null })
    const days = Math.min(Math.max(Number(req.query.days) || 7, 1), 90)
    res.json({ ok: true, data: await stats({ days }) })
  }))
  router.get('/audit', REVIEW, h(async (req, res) => res.json({ ok: true, data: await knowledge.auditLog({ limit: Number(req.query.limit) || 100 }) })))

  /* ---------------------------------------------------------------- accounts */

  router.get('/users', SUPER, h(async (req, res) => res.json({ ok: true, data: await users.list() })))
  router.post('/users', SUPER, h(async (req, res) => {
    const b = z.object({ email: z.string().trim().toLowerCase().email().max(254), name: z.string().trim().min(2).max(120), role: z.enum(['super_admin', 'editor', 'reviewer']) }).parse(req.body ?? {})
    res.status(201).json({ ok: true, data: await users.create({ ...b, adminId: req.admin._id }) })
  }))
  router.patch('/users/:id', SUPER, h(async (req, res) => {
    const b = z.object({ role: z.enum(['super_admin', 'editor', 'reviewer']).optional(), active: z.boolean().optional(), resetPassword: z.boolean().optional() }).parse(req.body ?? {})
    res.json({ ok: true, data: await users.update({ id: id.parse(req.params.id), ...b, adminId: req.admin._id }) })
  }))

  return router
}
