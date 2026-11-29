import mongoose, { Schema } from 'mongoose'
import { addReview } from './reviewModels.js'
import {
  CATEGORIES, COMMITMENT_TYPES, DOCUMENT_TYPES, EXTRACTION_STATUSES, NOT_SPECIFIED, PRIORITY_CATEGORIES,
  RESEARCH_SOURCE_TYPES, SOURCE_CLASSES, SOURCE_CATEGORIES, STATEMENT_CLASSES, STATEMENT_TYPES,
} from '../models/enums.js'

// Knowledge collections. They start EMPTY: content is added only from verified sources (Phase 6)
// through the review workflow (draft → in_review → approved by a different reviewer).

const str = (max, extra = {}) => ({ type: String, trim: true, maxlength: max, ...extra })
const url = { type: String, trim: true, maxlength: 2000, match: [/^https?:\/\//, 'must be an http(s) URL'] }

/* ---------- manifestos: one record per source document (and per version) ---------- */
const manifestoSchema = new Schema(
  {
    title: str(500, { required: true }),
    issuingOrganisation: str(300, { required: true }),
    author: str(300),
    publicationDate: { type: Date, default: null }, // null = unknown, never guessed
    originalUrl: url,
    archiveReference: str(1000), // research/documents/… (Phase 6 CLI) or gridfs:originals/<id> (Phase 12 uploads)
    pagesReference: str(200), // gridfs:originals/<id> of the extracted text per page (Phase 12 uploads)
    sha256: { type: String, match: [/^[a-f0-9]{64}$/, 'must be a SHA-256 hex digest'] },
    documentType: { type: String, enum: DOCUMENT_TYPES, required: true },
    documentVersion: { type: Number, min: 1, default: 1 },
    supersedes: { type: Schema.Types.ObjectId, ref: 'Manifesto', default: null },
    retrievalDate: Date,
    lastCheckedAt: Date,
    extractionStatus: { type: String, enum: EXTRACTION_STATUSES, default: 'pending' },
    sourceId: { type: String, match: [/^[A-Z]\d{3}$/, 'register id, e.g. C201'] }, // research/verification/source-register.csv
    sourceCategory: { type: String, enum: SOURCE_CATEGORIES },
    channel: str(300), // e.g. "X @atiku (verified)", "ADC National Secretariat"
  },
  { timestamps: true },
)
addReview(manifestoSchema)
manifestoSchema.pre('validate', function () {
  if (this.reviewStatus === 'approved' && this.extractionStatus !== 'checked') {
    this.invalidate('extractionStatus', 'A document is approved only after its extracted text has been checked.')
  }
})
manifestoSchema.index({ sha256: 1 }, { unique: true, partialFilterExpression: { sha256: { $type: 'string' } } })
manifestoSchema.index({ sourceId: 1 }, { unique: true, partialFilterExpression: { sourceId: { $type: 'string' } } })

/* ---------- manifestoSections: checked text of each section, with its page ---------- */
const sectionSchema = new Schema(
  {
    manifestoId: { type: Schema.Types.ObjectId, ref: 'Manifesto', required: true, index: true },
    chapter: str(300),
    sectionTitle: str(500, { required: true }),
    extractedContent: str(50_000, { required: true }),
    pageNumber: str(20, { match: [/^\d+(?:\s*[–-]\s*\d+)?$/, 'e.g. "14" or "14–15"'] }), // paginated documents
    locator: str(100), // unpaginated sources: "paragraph 53", "post", "statement"
    statementType: { type: String, enum: STATEMENT_TYPES, default: 'official_commitment' },
    commitmentType: { type: String, enum: COMMITMENT_TYPES },
    notSpecified: str(1000), // details the source does not give, so answers can say so
    policyId: { type: String, match: [/^P\d{3}$/, 'policy register id, e.g. P001'] },
    category: { type: String, enum: CATEGORIES, required: true },
    isPriority: { type: Boolean, default: false },
    keywords: { type: [str(100)], default: [] },
    extractionVerified: { type: Boolean, default: false },
  },
  { timestamps: true },
)
addReview(sectionSchema)
sectionSchema.pre('validate', function () {
  this.isPriority = PRIORITY_CATEGORIES.includes(this.category)
  if (!this.pageNumber && !this.locator) this.invalidate('pageNumber', 'A page number (or, for unpaginated sources, a locator) is required.')
  if (this.reviewStatus === 'approved' && !this.extractionVerified) {
    this.invalidate('extractionVerified', 'A section is approved only after its text has been checked against the original.')
  }
})
sectionSchema.index({ category: 1, reviewStatus: 1 })
sectionSchema.index({ manifestoId: 1, policyId: 1 }, { unique: true, partialFilterExpression: { policyId: { $type: 'string' } } })
sectionSchema.index({ sectionTitle: 'text', extractedContent: 'text', keywords: 'text' }, { weights: { sectionTitle: 5, keywords: 3, extractedContent: 1 }, name: 'section_text' })

/* ---------- policies: structured commitments; unstated details stay "Not specified in the source" ---------- */
const detail = str(5000, { default: NOT_SPECIFIED })
const policySchema = new Schema(
  {
    policyTitle: str(500, { required: true }),
    category: { type: String, enum: CATEGORIES, required: true },
    problem: detail,
    description: str(10_000, { required: true }), // the proposed solution, as stated
    implementation: detail,
    beneficiaries: detail,
    responsibleInstitution: detail,
    funding: detail,
    timeline: detail,
    expectedOutcome: detail,
    commitmentType: { type: String, enum: COMMITMENT_TYPES, required: true }, // "promises" vs "proposes" vs "aims"
    statementType: { type: String, enum: STATEMENT_TYPES, required: true },
    policyId: { type: String, match: [/^P\d{3}$/, 'policy register id, e.g. P001'] },
    sourceId: { type: String, match: [/^[A-Z]\d{3}$/, 'register id'] },
    // Official sources point to a document; unverified claims point to the media report instead.
    sourceDocument: { type: Schema.Types.ObjectId, ref: 'Manifesto', index: true },
    researchSource: { type: Schema.Types.ObjectId, ref: 'ResearchSource' },
    sourcePage: str(100, { required: true }), // page number or locator
    sourceSectionIds: [{ type: Schema.Types.ObjectId, ref: 'ManifestoSection' }],
  },
  { timestamps: true },
)
addReview(policySchema) // verificationStatus is copied from the source document by the import or admin service
policySchema.pre('validate', function () {
  if (this.statementType === 'unverified_claim') {
    if (!this.researchSource && !this.sourceDocument) this.invalidate('researchSource', 'An unverified claim must name the report it comes from.')
  } else if (!this.sourceDocument) this.invalidate('sourceDocument', 'An official or campaign statement must point to its source document.')
  if (this.statementType && !STATEMENT_CLASSES[this.statementType].includes(this.verificationStatus)) {
    this.invalidate('statementType', `A ${this.statementType.replace('_', ' ')} must come from a class ${STATEMENT_CLASSES[this.statementType].join(' or ')} source (this is class ${this.verificationStatus}).`)
  }
})
policySchema.index({ category: 1, reviewStatus: 1 })
policySchema.index({ policyId: 1 }, { unique: true, partialFilterExpression: { policyId: { $type: 'string' } } })

/* ---------- researchSources: every source found in research, including ones rejected as unofficial ---------- */
const researchSourceSchema = new Schema(
  {
    title: str(500, { required: true }),
    publisher: str(300, { required: true }),
    originalUrl: { ...url, required: true },
    sourceType: { type: String, enum: RESEARCH_SOURCE_TYPES, required: true },
    publicationDate: { type: Date, default: null },
    retrievalDate: { type: Date, required: true },
    supportingClaims: { type: [str(1000)], default: [] },
    disputeNotes: str(5000),
  },
  { timestamps: true },
)
addReview(researchSourceSchema)
researchSourceSchema.index({ originalUrl: 1 }, { unique: true })

/* ---------- chunks: retrieval index (rebuilt by `kb index`) ---------- */
const chunkSchema = new Schema(
  {
    sectionId: { type: Schema.Types.ObjectId, ref: 'ManifestoSection', required: true, index: true },
    manifestoId: { type: Schema.Types.ObjectId, ref: 'Manifesto', required: true, index: true },
    chunkIndex: { type: Number, min: 0, required: true },
    text: str(8000, { required: true }),
    heading: str(500), // section title, searched with the text (never shown as a quote)
    documentTitle: str(500),
    category: { type: String, enum: CATEGORIES, required: true },
    // Copied from the section so retrieval can filter without joins; refreshed on every re-index.
    verificationStatus: { type: String, enum: SOURCE_CLASSES, required: true },
    reviewStatus: { type: String, required: true },
    statementType: { type: String, enum: STATEMENT_TYPES, default: 'official_commitment' },
    commitmentType: { type: String, enum: COMMITMENT_TYPES },
    notSpecified: str(1000),
    sourceCategory: { type: String, enum: SOURCE_CATEGORIES },
    // Phase 7: meaning-based search. Compared in the API process (see retrieve.js); the model is recorded so a
    // model change is detected and the index rebuilt instead of mixing incompatible vectors.
    embedding: { type: [Number], default: undefined, select: false },
    embeddingModel: str(100),
  },
  { timestamps: true },
)
chunkSchema.index({ sectionId: 1, chunkIndex: 1 }, { unique: true })
chunkSchema.index({ reviewStatus: 1, verificationStatus: 1, category: 1 })
chunkSchema.index({ heading: 'text', text: 'text' }, { name: 'chunk_text_v2', weights: { heading: 3, text: 1 } })

export const Manifesto = mongoose.models.Manifesto || mongoose.model('Manifesto', manifestoSchema, 'manifestos')
export const ManifestoSection = mongoose.models.ManifestoSection || mongoose.model('ManifestoSection', sectionSchema, 'manifestoSections')
export const Policy = mongoose.models.Policy || mongoose.model('Policy', policySchema, 'policies')
export const ResearchSource = mongoose.models.ResearchSource || mongoose.model('ResearchSource', researchSourceSchema, 'researchSources')
export const Chunk = mongoose.models.Chunk || mongoose.model('Chunk', chunkSchema, 'chunks')
