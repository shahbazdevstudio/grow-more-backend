/**
 * Pure maths for Demo (paper) trading. No database, no network - easy to test.
 *
 * Money is USD. Wallet cash is kept as integer micro-dollars in the database so repeated $inc never drifts;
 * trade amounts are rounded to 6 decimals, quantities to 8.
 */
const r6 = (n) => Math.round((Number(n) + Number.EPSILON) * 1e6) / 1e6;
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const q8 = (n) => Math.round(Number(n) * 1e8) / 1e8;
const floor8 = (n) => Math.floor(Number(n) * 1e8 + 1e-4) / 1e8;
const toMicro = (usd) => Math.round(Number(usd) * 1e6);
const fromMicro = (m) => Number(m) / 1e6;

const MIN_TRADE_USD = 1;          // dust protection
const START_BALANCE = 100;        // every demo account starts with $100
const MAX_DEPOSIT = 1_000_000;    // per top-up
const MAX_BALANCE = 1_000_000_000;
const MAX_OPEN_POSITIONS = 200;

class DemoError extends Error {
  constructor(message, code = 'VALIDATION', extra = {}) { super(message); this.code = code; this.extra = extra; }
}

/**
 * Buy plan. Give either `amount` (USD to spend) or `quantity` (coins to get).
 * amount   -> you pay exactly `amount`, you receive floor(amount / price) coins
 * quantity -> you receive exactly `quantity`, you pay quantity * price
 */
function planBuy({ amount = null, quantity = null, price }) {
  if (!(price > 0)) throw new DemoError('No valid price is available for this coin right now.', 'MARKET_UNAVAILABLE');
  let qty; let cost;
  if (amount != null) { cost = r6(amount); qty = floor8(cost / price); } else { qty = q8(quantity); cost = r6(qty * price); }
  if (!(qty > 0)) throw new DemoError('That amount is too small to buy any of this coin.');
  if (cost < MIN_TRADE_USD) throw new DemoError(`The minimum demo trade is $${MIN_TRADE_USD}.`);
  return { quantity: qty, cost };
}

/**
 * Sell plan for an open position {quantity, invested}. `all` (or a quantity equal to what is left) closes it fully.
 * Cost basis of a partial sale is proportional: invested * sold / held.
 */
function planSell({ position, quantity = null, all = false, price }) {
  if (!(price >= 0) || !Number.isFinite(price)) throw new DemoError('No valid price is available for this coin right now.', 'MARKET_UNAVAILABLE');
  const held = q8(position.quantity);
  const qty = all || quantity == null ? held : q8(quantity);
  if (!(qty > 0)) throw new DemoError('Enter how much you want to sell.');
  if (qty > held + 1e-9) throw new DemoError(`You only hold ${held} of this trade.`, 'INSUFFICIENT_HOLDING', { available: held });
  const full = Math.abs(qty - held) < 1e-9;
  const soldQty = full ? held : qty;
  const proceeds = r6(soldQty * price);
  const costPart = full ? r6(position.invested) : r6((position.invested * soldQty) / held);
  const pnl = r6(proceeds - costPart);
  const pnlPct = costPart > 0 ? r2((pnl / costPart) * 100) : null;
  return { quantity: soldQty, full, proceeds, costPart, pnl, pnlPct, remainingQuantity: full ? 0 : q8(held - soldQty), remainingInvested: full ? 0 : r6(position.invested - costPart) };
}

/** Live (unrealised) numbers for an open position at `price` (null price -> unknown). */
function liveValue(position, price) {
  if (price == null) return { value: null, pnl: null, pnlPct: null };
  const value = r6(position.quantity * price);
  const pnl = r6(value - position.invested);
  return { value, pnl, pnlPct: position.invested > 0 ? r2((pnl / position.invested) * 100) : null };
}

module.exports = { r6, r2, q8, floor8, toMicro, fromMicro, planBuy, planSell, liveValue, DemoError, MIN_TRADE_USD, START_BALANCE, MAX_DEPOSIT, MAX_BALANCE, MAX_OPEN_POSITIONS };
