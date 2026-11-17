import helmet from 'helmet'
import cors from 'cors'
import { rateLimit } from 'express-rate-limit'
import { sendError } from './errors.js'

/**
 * Security headers for a JSON-only API: nothing here may be framed, scripted or embedded.
 * (The page's own CSP and Permissions-Policy are set by the frontend host, see docs/security-plan.md.)
 */
export const securityHeaders = () =>
  helmet({
    contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'same-site' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  })

/**
 * CORS allowlist from FRONTEND_URL. Listed origins get CORS headers; other origins get none, so the
 * browser blocks them. Requests without an Origin (same-origin through the proxy, curl, health checks)
 * are not affected. Never a wildcard.
 */
export const corsAllowlist = (origins) =>
  cors({
    origin: (origin, done) => done(null, Boolean(origin) && origins.includes(origin)),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'X-Session-Id', 'X-CSRF-Token', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
    credentials: true,
    maxAge: 600,
  })

/** Global per-IP limit across /api (health checks are exempt so monitoring never trips it). */
export const globalRateLimit = (limit) =>
  rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: (req) => req.path === '/health',
    handler: (req, res) => {
      res.set('Retry-After', String(Math.ceil((req.rateLimit.resetTime - Date.now()) / 1000) || 60))
      sendError(res, 429, 'RATE_LIMITED', 'Too many requests. Please wait a moment and try again.')
    },
  })
