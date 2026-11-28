const { Schema, model } = require('mongoose');
const { BUCKET_SCOPES, BUCKET_CATEGORIES } = require('../config/constants');

/**
 * One bucket-list wish. It belongs to a list ("scope"):
 *   month    -> period "YYYY-MM"   (goals for that month)
 *   year     -> period "YYYY"      (goals for that year)
 *   lifetime -> period null        (things to do once in a lifetime)
 */
const schema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: [true, 'Goal title is required.'], trim: true, maxlength: 140 },
    notes: { type: String, trim: true, maxlength: 1000, default: '' },
    scope: { type: String, enum: BUCKET_SCOPES, required: true },
    period: { type: String, default: null, match: /^(\d{4}(-\d{2})?)$/ },
    category: { type: String, enum: BUCKET_CATEGORIES, default: 'other' },
    completed: { type: Boolean, default: false },
    completedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
schema.index({ user: 1, deletedAt: 1, scope: 1, period: 1, completed: 1 });
module.exports = model('BucketItem', schema);
