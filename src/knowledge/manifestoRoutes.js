import { Router } from 'express'
import { Manifesto } from '../models/index.js'
import { OFFICIAL_CLASSES } from '../models/enums.js'

// GET /api/manifesto (Phase 11): the approved, officially sourced (A–D) documents behind the answers, for the
// "Full Manifesto" panel. Public and read-only; drafts, rejected and media items never appear.

const LABEL = { A: 'Joint ticket manifesto', B: 'ADC party manifesto', C: 'Atiku campaign statement', D: 'Amaechi campaign statement' }

export const toPublicDocument = (d) => ({
  id: String(d._id),
  title: d.title,
  issuingOrganisation: d.issuingOrganisation,
  publicationDate: d.publicationDate ? new Date(d.publicationDate).toISOString().slice(0, 10) : null,
  sourceClass: d.verificationStatus,
  label: LABEL[d.verificationStatus] ?? null,
  channel: d.channel ?? null,
  documentType: d.documentType,
  originalUrl: d.originalUrl ?? null,
})

/** The default lister: newest first. Injected so tests run without a database. */
export const listApprovedDocuments = async () =>
  Manifesto.find({ reviewStatus: 'approved', verificationStatus: { $in: OFFICIAL_CLASSES } })
    .sort({ publicationDate: -1 })
    .select('title issuingOrganisation publicationDate verificationStatus channel documentType originalUrl')
    .lean()

export function manifestoRouter({ listDocuments, isDbConnected }) {
  const router = Router()
  router.get('/', async (req, res, next) => {
    try {
      const docs = isDbConnected() ? (await listDocuments()).map(toPublicDocument) : []
      res.set('Cache-Control', 'public, max-age=60')
      res.json({
        ok: true,
        data: {
          // false until a joint Atiku–Amaechi manifesto (class A) is approved: the panel then says so plainly.
          jointManifesto: docs.some((d) => d.sourceClass === 'A'),
          documents: docs,
        },
      })
    } catch (err) {
      next(err)
    }
  })
  return router
}
