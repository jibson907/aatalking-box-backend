import mongoose, { Schema } from 'mongoose'
import { ADMIN_ROLES } from '../models/enums.js'

// Admin accounts and the audit trail. Login, hashing (scrypt, src/lib/auth.js) and permissions: Phase 12.

const adminUserSchema = new Schema(
  {
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254, match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'must be an e-mail address'] },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    passwordHash: { type: String, required: true, select: false }, // never returned by default queries
    role: { type: String, enum: ADMIN_ROLES, required: true },
    active: { type: Boolean, default: true },
    failedLoginCount: { type: Number, min: 0, default: 0 },
    lockedUntil: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    tokenVersion: { type: Number, min: 0, default: 0 }, // bump to sign out everywhere
    mustChangePassword: { type: Boolean, default: true }, // set for new accounts and resets (temporary password)
  },
  {
    timestamps: true,
    toJSON: { transform: (_doc, ret) => (delete ret.passwordHash, ret) },
  },
)
adminUserSchema.index({ email: 1 }, { unique: true })

/**
 * Every review or classification change is recorded, so no document can be marked official without a
 * recorded basis and a named person (brief Part 10). Kept for RETENTION_AUDIT_DAYS (default 365).
 */
const auditLogSchema = new Schema(
  {
    adminId: { type: Schema.Types.ObjectId, ref: 'AdminUser', required: true, index: true },
    action: { type: String, required: true, match: [/^[a-z_]+\.[a-z_]+$/, 'e.g. "source.classify"'], maxlength: 60 },
    entityType: { type: String, enum: ['Manifesto', 'ManifestoSection', 'Policy', 'ResearchSource', 'AdminUser', 'Chunk'], required: true },
    entityId: { type: Schema.Types.ObjectId, required: true, index: true },
    before: { type: Schema.Types.Mixed },
    after: { type: Schema.Types.Mixed },
    verificationBasis: { type: String, maxlength: 5000 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
)
auditLogSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'ttl_expiresAt' })
// Audit entries are append-only.
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace']) {
  auditLogSchema.pre(op, function () {
    throw new Error('Audit log entries cannot be changed.')
  })
}

export const AdminUser = mongoose.models.AdminUser || mongoose.model('AdminUser', adminUserSchema, 'adminUsers')
export const AuditLog = mongoose.models.AuditLog || mongoose.model('AuditLog', auditLogSchema, 'auditLogs')
