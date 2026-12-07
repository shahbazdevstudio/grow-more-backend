const { Schema, model } = require('mongoose');

/**
 * One demo trade = one position.
 *   open   : bought, still held   (quantity = what is left, invested = what it cost)
 *   closed : sold                 (sellPrice, proceeds, pnl, pnlPct, closedAt)
 * Selling only part of an open position keeps the rest open and writes the sold part as a separate closed trade.
 */
const schema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    coinId: { type: String, required: true, trim: true, maxlength: 100 }, // CoinGecko id, e.g. "bitcoin"
    symbol: { type: String, required: true, uppercase: true, trim: true, maxlength: 24 },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    image: { type: String, default: '', maxlength: 500 },
    status: { type: String, enum: ['open', 'closed'], default: 'open' },
    quantity: { type: Number, required: true, min: 0 },
    buyPrice: { type: Number, required: true, min: 0 },
    invested: { type: Number, required: true, min: 0 },
    openedAt: { type: Date, required: true, default: Date.now },
    // closed only
    sellPrice: { type: Number, default: null },
    proceeds: { type: Number, default: null },
    pnl: { type: Number, default: null },
    pnlPct: { type: Number, default: null },
    closedAt: { type: Date, default: null },
    parent: { type: Schema.Types.ObjectId, ref: 'DemoTrade', default: null }, // set when this sale was split off a bigger position
    activityAt: { type: Date, required: true, default: Date.now }, // openedAt, or closedAt once sold: used for sorting and date filters
  },
  { timestamps: true }
);
schema.index({ user: 1, status: 1, activityAt: -1 });
schema.index({ user: 1, coinId: 1, activityAt: -1 });
module.exports = model('DemoTrade', schema);
