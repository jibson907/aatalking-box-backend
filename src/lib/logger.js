import pino from 'pino'

/**
 * Structured JSON logger. Secrets and personal data are redacted (docs/security-plan.md §2):
 * auth headers, cookies, anything named password/token/secret, and the connection string.
 * Visitor message text is never passed to the logger.
 */
export function createLogger({ level = 'info' } = {}) {
  return pino({
    level,
    base: undefined, // no hostname/pid noise
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-csrf-token"]',
        'res.headers["set-cookie"]',
        '*.password',
        '*.token',
        '*.secret',
        '*.MONGODB_URI',
        '*.GEMINI_API_KEY',
      ],
      censor: '[redacted]',
    },
  })
}
