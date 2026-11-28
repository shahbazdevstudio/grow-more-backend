const H = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../utils/dates');

let ctx, c, b;
const T = () => H.today();

test.before(async () => {
  ctx = await H.boot('growmore_t_bucket');
  await H.createOwner('1234'); c = await H.signedIn(ctx.base, '1234');
  const { User } = ctx.models; const jwt = require('jsonwebtoken'); const env = require('../config/env');
  const u2 = await User.create({ pinHash: 'x', displayName: 'Other' });
  b = new H.Client(ctx.base); b.cookie = 'gm_token=' + jwt.sign({ sub: String(u2._id), tv: 0, st: Math.floor(Date.now() / 1000) }, env.jwtSecret, { algorithm: 'HS256', expiresIn: '1h' });
});
test.after(() => ctx.stop());

test('bucket: create in all three lists, tick, counts add up', async () => {
  const m = await c.post('/bucket', { title: 'Finish the course', scope: 'month', category: 'learning' }); assert.equal(m.status, 201);
  assert.equal(m.data.item.period, T().slice(0, 7));
  const y = await c.post('/bucket', { title: 'Read 12 books', scope: 'year' }); assert.equal(y.data.item.period, T().slice(0, 4));
  const l = await c.post('/bucket', { title: 'See the northern lights', scope: 'lifetime', category: 'travel' }); assert.equal(l.data.item.period, null);
  assert.equal((await c.put(`/bucket/${m.data.item.id}/complete`, { completed: true })).data.item.completed, true);
  const r = await c.get('/bucket?scope=month'); assert.equal(r.status, 200);
  assert.deepEqual(r.data.stats, { total: 1, done: 1, open: 0 });
  assert.deepEqual(r.data.summary.month, { total: 1, done: 1 }); assert.deepEqual(r.data.summary.year, { total: 1, done: 0 }); assert.deepEqual(r.data.summary.lifetime, { total: 1, done: 0 });
});

test('bucket: lists are separate per period; filters work', async () => {
  const nextYear = String(Number(T().slice(0, 4)) + 1);
  await c.post('/bucket', { title: 'Next year plan', scope: 'year', period: nextYear });
  assert.equal((await c.get(`/bucket?scope=year&period=${nextYear}`)).data.items.length, 1);
  assert.equal((await c.get('/bucket?scope=year')).data.items.some((i) => i.title === 'Next year plan'), false);
  assert.equal((await c.get('/bucket?scope=lifetime&category=travel')).data.items.length, 1);
  assert.equal((await c.get('/bucket?scope=month&status=pending')).data.items.length, 0);
});

test('bucket: edit, delete + undo, validation, other owner cannot touch it', async () => {
  const it = (await c.post('/bucket', { title: 'Temp', scope: 'lifetime' })).data.item;
  assert.equal((await c.put(`/bucket/${it.id}`, { title: 'Temp 2', scope: 'lifetime', notes: 'n' })).data.item.title, 'Temp 2');
  assert.equal((await b.put(`/bucket/${it.id}`, { title: 'hack', scope: 'lifetime' })).status, 404);
  assert.equal((await b.del(`/bucket/${it.id}`)).status, 404);
  assert.equal((await c.del(`/bucket/${it.id}`)).status, 200);
  assert.equal((await c.get('/bucket?scope=lifetime')).data.items.some((i) => i.id === it.id), false);
  assert.equal((await c.post(`/bucket/${it.id}/restore`)).status, 200);
  assert.equal((await c.get('/bucket?scope=lifetime')).data.items.some((i) => i.id === it.id), true);
  assert.equal((await c.post('/bucket', { title: '', scope: 'year' })).status, 400);
  assert.equal((await c.post('/bucket', { title: 'x', scope: 'decade' })).status, 400);
  assert.equal((await b.get('/bucket?scope=lifetime')).data.items.length, 0);
  void D;
});

test('challenge: a 1000-day challenge can be created and listed', async () => {
  const r = await c.post('/challenges', { name: 'Long run', totalDays: 1000, passPercent: 80, tasks: [{ title: 'Walk', points: 10 }] });
  assert.equal(r.status, 201); assert.equal(r.data.challenge.totalDays, 1000);
  const full = await c.get(`/challenges/${r.data.challenge.id}`); assert.equal(full.data.challenge.days.length, 1000);
  assert.equal((await c.post('/challenges', { name: 'Too long', totalDays: 36501, passPercent: 80, tasks: [{ title: 'x', points: 1 }] })).status, 400);
});
