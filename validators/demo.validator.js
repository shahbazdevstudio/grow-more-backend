const v = require('./common');

const COIN_ID = /^[a-z0-9][a-z0-9._-]{0,99}$/;
const coinId = (x) => {
  if (typeof x !== 'string' || !COIN_ID.test(x)) throw v.bad('Choose a coin.');
  return x;
};

/** Positive number with at most 8 decimals. */
const quantity = (x, name = 'Quantity') => {
  if (typeof x === 'boolean' || (typeof x === 'object' && x !== null)) throw v.bad(`${name} must be a number.`);
  const n = Number(x);
  if (x === '' || x === null || x === undefined || !Number.isFinite(n) || n <= 0) throw v.bad(`${name} must be greater than zero.`);
  if (Math.abs(n * 1e8 - Math.round(n * 1e8)) > 1e-4) throw v.bad(`${name} can have at most 8 decimal places.`);
  if (n > 1e12) throw v.bad(`${name} is too large.`);
  return n;
};
const has = (x) => x !== undefined && x !== null && x !== '';

/** Buy by USD amount OR by coin quantity - exactly one of them. */
exports.parseBuy = (b = {}) => {
  if (has(b.amount) === has(b.quantity)) throw v.bad('Enter either an amount in USD or a quantity.');
  return {
    coinId: coinId(b.coinId),
    amount: has(b.amount) ? v.money(b.amount, 'Amount', { max: 1e9 }) : null,
    quantity: has(b.quantity) ? quantity(b.quantity) : null,
  };
};

/** Sell part of a trade (quantity) or all of it. */
exports.parseSell = (b = {}) => {
  if (b.all === true) return { all: true, quantity: null };
  return { all: false, quantity: quantity(b.quantity, 'Quantity to sell') };
};

exports.parseDeposit = (b = {}) => ({ amount: v.money(b.amount, 'Amount', { max: 1_000_000 }) });

exports.parseTradeList = (q = {}) => {
  const s = (x) => (typeof x === 'string' ? x : undefined);
  const out = {
    status: v.oneOf(s(q.status), ['all', 'open', 'closed'], 'Status', { required: false, def: 'all' }),
    result: v.oneOf(s(q.result), ['profit', 'loss'], 'Result', { required: false, def: null }),
    range: v.oneOf(s(q.range), ['all', 'today', '7d', '30d'], 'Period', { required: false, def: 'all' }),
    sort: v.oneOf(s(q.sort), ['newest', 'oldest'], 'Sort', { required: false, def: 'newest' }),
    coin: s(q.coin) ? coinId(s(q.coin)) : null,
    page: Math.max(1, parseInt(q.page, 10) || 1),
    limit: Math.min(100, Math.max(1, parseInt(q.limit, 10) || 25)),
  };
  if (out.result) out.status = 'closed'; // profit / loss only exists for sold trades
  return out;
};
