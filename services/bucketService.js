const { BucketItem } = require('../models');
const ApiError = require('../utils/ApiError');
const { dto } = require('../utils/dto');
const D = require('../utils/dates');
const { oid } = require('./balanceService');

const notFound = () => new ApiError(404, 'Goal not found.', 'NOT_FOUND');
async function getLive(userId, id) {
  const it = await BucketItem.findOne({ _id: id, user: userId, deletedAt: null });
  if (!it) throw notFound();
  return it;
}

const periodsFor = (today) => ({ month: today.slice(0, 7), year: today.slice(0, 4), lifetime: null });

/** done / total of the list that is current right now, for the three tabs and the summary cards. */
async function summary(userId, today) {
  const cur = periodsFor(today);
  const rows = await BucketItem.aggregate([
    { $match: { user: oid(userId), deletedAt: null, $or: [{ scope: 'month', period: cur.month }, { scope: 'year', period: cur.year }, { scope: 'lifetime' }] } },
    { $group: { _id: { scope: '$scope', completed: '$completed' }, n: { $sum: 1 } } },
  ]);
  const out = { month: { total: 0, done: 0 }, year: { total: 0, done: 0 }, lifetime: { total: 0, done: 0 } };
  rows.forEach((r) => { out[r._id.scope].total += r.n; if (r._id.completed) out[r._id.scope].done += r.n; });
  return out;
}

async function list(userId, tz, f) {
  const today = D.todayIn(tz);
  const base = { user: oid(userId), deletedAt: null, scope: f.scope, period: f.period };
  const match = { ...base };
  if (f.status === 'pending') match.completed = false;
  if (f.status === 'completed') match.completed = true;
  if (f.category !== 'all') match.category = f.category;
  const [rows, totals, summ] = await Promise.all([
    BucketItem.find(match).sort({ completed: 1, createdAt: -1, _id: -1 }).lean(),
    BucketItem.aggregate([{ $match: base }, { $group: { _id: '$completed', n: { $sum: 1 } } }]),
    summary(userId, today),
  ]);
  const done = (totals.find((t) => t._id === true) || { n: 0 }).n;
  const open = (totals.find((t) => t._id === false) || { n: 0 }).n;
  return { items: rows.map(dto), scope: f.scope, period: f.period, stats: { total: done + open, done, open }, summary: summ, today };
}

const create = async (userId, data) => dto(await BucketItem.create({ ...data, user: userId }));

async function update(userId, id, data) {
  const it = await getLive(userId, id);
  it.set(data); await it.save(); return dto(it);
}
async function setCompleted(userId, id, completed) {
  const it = await getLive(userId, id);
  it.completed = completed; it.completedAt = completed ? new Date() : null; await it.save(); return dto(it);
}
async function remove(userId, id) { const it = await getLive(userId, id); it.deletedAt = new Date(); await it.save(); return dto(it); }
async function restore(userId, id) {
  const it = await BucketItem.findOne({ _id: id, user: userId, deletedAt: { $ne: null } });
  if (!it) throw new ApiError(404, 'Nothing to restore.', 'NOT_FOUND');
  it.deletedAt = null; await it.save(); return dto(it);
}
module.exports = { list, create, update, setCompleted, remove, restore, summary };
