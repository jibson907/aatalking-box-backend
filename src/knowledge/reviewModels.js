import { Schema } from 'mongoose'
import { OFFICIAL_CLASSES, REVIEW_STATUSES, SOURCE_CLASSES } from '../models/enums.js'

/**
 * Review fields shared by every knowledge collection, with the rules from the brief:
 * - nothing is "approved" without an approver, and the approver is not the person who submitted it;
 * - an official class (A–D) always has a recorded verification basis.
 */
export function addReview(schema, { verification = true } = {}) {
  schema.add({
    reviewStatus: { type: String, enum: REVIEW_STATUSES, default: 'draft', index: true },
    review: {
      submittedBy: { type: Schema.Types.ObjectId, ref: 'AdminUser' },
      approvedBy: { type: Schema.Types.ObjectId, ref: 'AdminUser' },
      approvedAt: Date,
      notes: { type: String, maxlength: 2000 },
    },
  })
  if (verification) {
    schema.add({
      verificationStatus: { type: String, enum: SOURCE_CLASSES, default: 'F', index: true },
      verificationBasis: { type: String, trim: true, maxlength: 5000 },
    })
  }

  schema.pre('validate', function () {
    if (this.reviewStatus === 'approved') {
      if (!this.review?.approvedBy) this.invalidate('review.approvedBy', 'An approved record needs an approver.')
      else if (this.review.submittedBy && this.review.submittedBy.equals(this.review.approvedBy)) {
        this.invalidate('review.approvedBy', 'The approver must be a different person from the submitter.')
      }
      if (!this.review?.approvedAt) this.review.approvedAt = new Date()
    }
    if (verification && OFFICIAL_CLASSES.includes(this.verificationStatus) && !(this.verificationBasis?.length >= 20)) {
      this.invalidate('verificationBasis', `Class ${this.verificationStatus} needs a recorded verification basis (evidence and links).`)
    }
  })
}
