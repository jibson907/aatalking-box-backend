// Admin accounts (Phase 12). Only a super_admin manages accounts. New accounts and password resets get a
// temporary password, shown once, which must be changed at first login.

import { AdminUser, AuditLog } from '../../models/index.js'
import { ADMIN_ROLES } from '../../models/enums.js'
import { hashPassword, passwordProblem, temporaryPassword, verifyPassword } from '../../lib/auth.js'
import { retentionDate } from '../../lib/privacy.js'
import { AdminError } from './knowledge.js'

const fail = (message, status = 400, code = 'VALIDATION_ERROR') => {
  throw new AdminError(message, status, code)
}
const publicUser = (u) => ({ id: String(u._id), email: u.email, name: u.name, role: u.role, active: u.active, mustChangePassword: u.mustChangePassword, lastLoginAt: u.lastLoginAt ?? null, lockedUntil: u.lockedUntil ?? null })

export function createUserAdmin({ auditDays = 365 }) {
  const audit = (adminId, action, entityId, before, after) => AuditLog.create({ adminId, action, entityType: 'AdminUser', entityId, before, after, expiresAt: retentionDate(auditDays) })

  async function ensureAnotherSuperAdmin(exceptId) {
    const n = await AdminUser.countDocuments({ role: 'super_admin', active: true, _id: { $ne: exceptId } })
    if (!n) fail('There must always be at least one active super admin.', 409, 'CONFLICT')
  }

  return {
    publicUser,

    async list() {
      return (await AdminUser.find().sort({ createdAt: 1 }).lean()).map(publicUser)
    },

    async create({ email, name, role, adminId }) {
      if (!ADMIN_ROLES.includes(role)) fail('Choose a role.')
      if (await AdminUser.exists({ email: String(email).toLowerCase() })) fail('An account with this e-mail already exists.', 409, 'CONFLICT')
      const password = temporaryPassword()
      const u = await AdminUser.create({ email, name, role, passwordHash: await hashPassword(password), mustChangePassword: true })
      await audit(adminId, 'user.create', u._id, null, { email: u.email, role })
      return { user: publicUser(u), temporaryPassword: password }
    },

    async update({ id, role, active, resetPassword, adminId }) {
      const u = (await AdminUser.findById(id)) ?? fail('Account not found.', 404, 'NOT_FOUND')
      const before = publicUser(u)
      const self = String(u._id) === String(adminId)
      if (self && (active === false || (role && role !== u.role))) fail('You cannot deactivate your own account or change your own role.', 409, 'CONFLICT')
      if (u.role === 'super_admin' && ((role && role !== 'super_admin') || active === false)) await ensureAnotherSuperAdmin(u._id)
      if (role) {
        if (!ADMIN_ROLES.includes(role)) fail('Unknown role.')
        u.role = role
      }
      if (typeof active === 'boolean') u.active = active
      let password = null
      if (resetPassword) {
        password = temporaryPassword()
        u.passwordHash = await hashPassword(password)
        u.mustChangePassword = true
        u.failedLoginCount = 0
        u.lockedUntil = null
      }
      // Any change signs the account out everywhere.
      u.tokenVersion += 1
      await u.save()
      await audit(adminId, 'user.update', u._id, before, { ...publicUser(u), passwordReset: Boolean(resetPassword) })
      return { user: publicUser(u), temporaryPassword: password }
    },

    async changePassword({ id, current, next }) {
      const u = (await AdminUser.findById(id).select('+passwordHash')) ?? fail('Account not found.', 404, 'NOT_FOUND')
      if (!(await verifyPassword(current, u.passwordHash))) fail('Your current password is not correct.', 403, 'FORBIDDEN')
      const problem = passwordProblem(next, u.email)
      if (problem) fail(problem)
      if (await verifyPassword(next, u.passwordHash)) fail('Choose a password different from the current one.')
      u.passwordHash = await hashPassword(next)
      u.mustChangePassword = false
      u.tokenVersion += 1 // other sessions end; the caller issues a new cookie
      await u.save()
      await audit(u._id, 'user.password', u._id, null, { changed: true })
      return u
    },
  }
}
