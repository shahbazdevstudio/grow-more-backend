const { DemoWallet, DemoTrade } = require('../models');
const ApiError = require('../utils/ApiError');
const { dto } = require('../utils/dto');
const { oid } = require('./balanceService');
const market = require('./marketService');
const M = require('./demoMath');

/** Maps the pure maths errors to API errors (409 for business-rule problems, 400 for bad input). */
async function guard(fn) {
  try { return await fn(); } catch (e) {
    if (e instanceof M.DemoError) throw new ApiError(e.code === 'VALIDATION' ? 400 : e.code === 'MARKET_UNAVAILABLE' ? 503 : 409, e.message, e.code, e.extra);
    throw e;
  }
}

const walletDto = (w) => ({ balance: M.fromMicro(w.balanceMicro), startingBalance: w.startingBalance, deposited: w.deposited, funded: M.r6(w.startingBalance + w.deposited), resets: w.resets });
const tradeDto = (t) => dto(t);

/** The demo wallet is created on first use with the $100 starting balance. */
async function ensureWallet(userId) {
  const q = { user: userId };
  const set = { $setOnInsert: { user: userId, balanceMicro: M.toMicro(M.START_BALANCE), startingBalance: M.START_BALANCE, deposited: 0, resets: 0 } };
  try { return await DemoWallet.findOneAndUpdate(q, set, { upsert: true, new: true }); } catch (e) {
    if (e && e.code === 11000) return DemoWallet.findOne(q); // two first requests raced: the other one created it
    throw e;
  }
}

async function openCoinIds(userId) { return DemoTrade.distinct('coinId', { user: userId, status: 'open' }); }

/** Everything the dashboard needs except live prices (those come from /demo/market). */
async function portfolio(userId) {
  const w = await ensureWallet(userId);
  const uid = oid(userId);
  const [open, closedAgg, counts, coins, best] = await Promise.all([
    DemoTrade.find({ user: userId, status: 'open' }).sort({ openedAt: -1 }).limit(M.MAX_OPEN_POSITIONS).lean(),
    DemoTrade.aggregate([{ $match: { user: uid, status: 'closed' } }, { $group: {
      _id: null, count: { $sum: 1 }, pnl: { $sum: '$pnl' }, volume: { $sum: '$proceeds' },
      profit: { $sum: { $cond: [{ $gt: ['$pnl', 0] }, '$pnl', 0] } }, loss: { $sum: { $cond: [{ $lt: ['$pnl', 0] }, '$pnl', 0] } },
      wins: { $sum: { $cond: [{ $gt: ['$pnl', 0] }, 1, 0] } }, losses: { $sum: { $cond: [{ $lt: ['$pnl', 0] }, 1, 0] } },
    } }]),
    DemoTrade.aggregate([{ $match: { user: uid } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    DemoTrade.aggregate([{ $match: { user: uid } }, { $sort: { activityAt: -1 } }, { $group: { _id: '$coinId', symbol: { $first: '$symbol' }, name: { $first: '$name' }, image: { $first: '$image' }, trades: { $sum: 1 } } }, { $sort: { name: 1 } }]),
    DemoTrade.findOne({ user: userId, status: 'closed' }).sort({ pnl: -1 }).lean(),
  ]);
  const c = closedAgg[0] || { count: 0, pnl: 0, profit: 0, loss: 0, wins: 0, losses: 0, volume: 0 };
  const n = Object.fromEntries(counts.map((x) => [x._id, x.n]));
  const decided = c.wins + c.losses;
  return {
    wallet: walletDto(w),
    positions: open.map(tradeDto),
    realized: {
      closed: c.count, pnl: M.r6(c.pnl), profit: M.r6(c.profit), loss: M.r6(c.loss), wins: c.wins, losses: c.losses,
      winRate: decided ? Math.round((c.wins / decided) * 1000) / 10 : null,
      best: best && best.pnl > 0 ? { pnl: best.pnl, symbol: best.symbol, name: best.name } : null,
    },
    counts: { total: (n.open || 0) + (n.closed || 0), open: n.open || 0, closed: n.closed || 0 },
    coins: coins.map((x) => ({ id: x._id, symbol: x.symbol, name: x.name, image: x.image, trades: x.trades })),
  };
}

async function listTrades(userId, f) {
  const q = { user: userId };
  if (f.status !== 'all') q.status = f.status;
  if (f.coin) q.coinId = f.coin;
  if (f.result === 'profit') q.pnl = { $gt: 0 };
  if (f.result === 'loss') q.pnl = { $lt: 0 };
  const days = { today: 0, '7d': 6, '30d': 29 }[f.range];
  if (days !== undefined) { const d = new Date(); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() - days); q.activityAt = { $gte: d }; }
  const sort = { activityAt: f.sort === 'oldest' ? 1 : -1, _id: f.sort === 'oldest' ? 1 : -1 };
  const [items, total] = await Promise.all([DemoTrade.find(q).sort(sort).skip((f.page - 1) * f.limit).limit(f.limit).lean(), DemoTrade.countDocuments(q)]);
  return { items: items.map(tradeDto), pagination: { page: f.page, limit: f.limit, total, pages: Math.max(1, Math.ceil(total / f.limit)) } };
}

async function buy(userId, input) {
  await ensureWallet(userId);
  const open = await DemoTrade.countDocuments({ user: userId, status: 'open' });
  if (open >= M.MAX_OPEN_POSITIONS) throw new ApiError(409, `You can hold at most ${M.MAX_OPEN_POSITIONS} active trades. Sell some first.`, 'LIMIT');
  const q = await market.quote(input.coinId, { top100Only: true });
  const coin = q.coin;
  const plan = await guard(() => M.planBuy({ amount: input.amount, quantity: input.quantity, price: q.price }));
  const micro = M.toMicro(plan.cost);
  // atomic: the money is taken only if there is enough cash - two quick taps can never overspend
  const w = await DemoWallet.findOneAndUpdate({ user: userId, balanceMicro: { $gte: micro } }, { $inc: { balanceMicro: -micro } }, { new: true });
  if (!w) {
    const cur = await ensureWallet(userId);
    throw new ApiError(409, `Not enough demo cash. You have $${M.fromMicro(cur.balanceMicro).toFixed(2)} but this trade costs $${plan.cost.toFixed(2)}.`, 'INSUFFICIENT_FUNDS', { available: M.fromMicro(cur.balanceMicro), needed: plan.cost });
  }
  const now = new Date();
  try {
    const t = await DemoTrade.create({ user: userId, coinId: coin.id, symbol: coin.symbol, name: coin.name, image: coin.image, status: 'open', quantity: plan.quantity, buyPrice: q.price, invested: plan.cost, openedAt: now, activityAt: now });
    return { trade: tradeDto(t), wallet: walletDto(w), price: q.price };
  } catch (e) {
    await DemoWallet.updateOne({ user: userId }, { $inc: { balanceMicro: micro } }); // give the cash back if the trade could not be saved
    throw e;
  }
}

async function sell(userId, id, input) {
  const pos = await DemoTrade.findOne({ _id: id, user: userId });
  if (!pos) throw new ApiError(404, 'Trade not found.', 'NOT_FOUND');
  if (pos.status !== 'open') throw new ApiError(409, 'This trade is already closed.', 'ALREADY_CLOSED');
  const q = await market.quote(pos.coinId);
  const plan = await guard(() => M.planSell({ position: pos, quantity: input.quantity, all: input.all, price: q.price }));
  const now = new Date();
  const conflict = () => new ApiError(409, 'This trade just changed. Refresh and try again.', 'CONFLICT');
  let closed;
  if (plan.full) {
    closed = await DemoTrade.findOneAndUpdate({ _id: pos._id, user: userId, status: 'open', quantity: pos.quantity },
      { $set: { status: 'closed', sellPrice: q.price, proceeds: plan.proceeds, pnl: plan.pnl, pnlPct: plan.pnlPct, closedAt: now, activityAt: now } }, { new: true });
    if (!closed) throw conflict();
  } else {
    const upd = await DemoTrade.findOneAndUpdate({ _id: pos._id, user: userId, status: 'open', quantity: pos.quantity },
      { $set: { quantity: plan.remainingQuantity, invested: plan.remainingInvested } }, { new: true });
    if (!upd) throw conflict();
    try {
      closed = await DemoTrade.create({ user: userId, coinId: pos.coinId, symbol: pos.symbol, name: pos.name, image: pos.image, status: 'closed', quantity: plan.quantity, buyPrice: pos.buyPrice,
        invested: plan.costPart, openedAt: pos.openedAt, sellPrice: q.price, proceeds: plan.proceeds, pnl: plan.pnl, pnlPct: plan.pnlPct, closedAt: now, activityAt: now, parent: pos._id });
    } catch (e) {
      await DemoTrade.updateOne({ _id: pos._id }, { $set: { quantity: pos.quantity, invested: pos.invested } }); // undo the split
      throw e;
    }
  }
  const w = await DemoWallet.findOneAndUpdate({ user: userId }, { $inc: { balanceMicro: M.toMicro(plan.proceeds) } }, { new: true });
  return { trade: tradeDto(closed), wallet: walletDto(w), price: q.price };
}

async function deposit(userId, amount) {
  await ensureWallet(userId);
  const micro = M.toMicro(amount);
  const w = await DemoWallet.findOneAndUpdate({ user: userId, balanceMicro: { $lte: M.toMicro(M.MAX_BALANCE) - micro } }, { $inc: { balanceMicro: micro, deposited: amount } }, { new: true });
  if (!w) throw new ApiError(409, 'That would exceed the maximum demo balance.', 'LIMIT');
  return walletDto(w);
}

/** Back to a fresh $100 and no trades. Runs only after the PIN check. */
async function reset(userId) {
  const removed = await DemoTrade.deleteMany({ user: userId });
  const w = await DemoWallet.findOneAndUpdate({ user: userId }, { $set: { balanceMicro: M.toMicro(M.START_BALANCE), startingBalance: M.START_BALANCE, deposited: 0 }, $inc: { resets: 1 } }, { upsert: true, new: true });
  return { wallet: walletDto(w), removed: removed.deletedCount };
}

module.exports = { portfolio, listTrades, buy, sell, deposit, reset, openCoinIds, ensureWallet };
