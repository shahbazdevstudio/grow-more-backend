const { Schema, model } = require('mongoose');
const { START_BALANCE, toMicro } = require('../services/demoMath');

/**
 * The virtual cash of the Demo (paper) trading account - completely separate from real accounts and the real Trading module.
 * Cash is stored as integer micro-dollars so repeated $inc operations can never drift.
 */
const schema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    balanceMicro: { type: Number, required: true, default: () => toMicro(START_BALANCE), min: 0 },
    startingBalance: { type: Number, default: START_BALANCE },
    deposited: { type: Number, default: 0 }, // total added after the starting $100 (each top-up needs the PIN)
    resets: { type: Number, default: 0 },
  },
  { timestamps: true }
);
module.exports = model('DemoWallet', schema);
