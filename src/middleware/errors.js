import { ZodError } from 'zod'

/** An error with an API error code and HTTP status (docs/api-documentation.md "Error codes"). */
export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

export const sendError = (res, status, code, message, details) =>
  res.status(status).json({ ok: false, error: { code, message, ...(details ? { details } : {}) } })

/** Unknown /api route. */
export function notFound(req, res) {
  sendError(res, 404, 'NOT_FOUND', 'This endpoint does not exist.')
}

/**
 * Last middleware: turns every error into the standard envelope. Visitors get a generic message;
 * the details go to the server log with the request id (never stack traces in responses).
 */
export function errorHandler(err, req, res, _next) {
  if (res.headersSent) return req.log?.error({ err }, 'error after response started')

  if (err instanceof ApiError) return sendError(res, err.status, err.code, err.message, err.details)
  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
    return sendError(res, 400, 'VALIDATION_ERROR', 'The request is not valid.', details)
  }
  // Errors raised by express.json()
  if (err.type === 'entity.parse.failed') return sendError(res, 400, 'VALIDATION_ERROR', 'The request body is not valid JSON.')
  if (err.type === 'entity.too.large') return sendError(res, 413, 'PAYLOAD_TOO_LARGE', 'The request is too large.')
  if (err.type === 'encoding.unsupported' || err.type === 'charset.unsupported') {
    return sendError(res, 415, 'VALIDATION_ERROR', 'Unsupported request encoding.')
  }

  req.log?.error({ err }, 'unhandled error')
  sendError(res, 500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.')
}
