const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../validators/bucket.validator');

const TODAY = '2026-11-28';

test('bucket validator: each list gets the right period', () => {
  assert.equal(V.parseItem({ title: 'Run 5k', scope: 'month' }, TODAY).period, '2026-11'); // defaults to this month
  assert.equal(V.parseItem({ title: 'Read 12 books', scope: 'year' }, TODAY).period, '2026');
  assert.equal(V.parseItem({ title: 'Visit Hunza', scope: 'lifetime', period: '2030' }, TODAY).period, null); // lifetime never has a period
  assert.equal(V.parseItem({ title: 'Launch', scope: 'month', period: '2027-01' }, TODAY).period, '2027-01');
  assert.equal(V.parseItem({ title: 'Save', scope: 'year', period: '2028' }, TODAY).period, '2028');
});

test('bucket validator: rejects bad input', () => {
  assert.throws(() => V.parseItem({ title: '', scope: 'year' }, TODAY), /required/);
  assert.throws(() => V.parseItem({ title: 'x' }, TODAY), /List is required/);
  assert.throws(() => V.parseItem({ title: 'x', scope: 'week' }, TODAY), /must be one of/);
  assert.throws(() => V.parseItem({ title: 'x', scope: 'month', period: '2026-13' }, TODAY), /Month must look like/);
  assert.throws(() => V.parseItem({ title: 'x', scope: 'year', period: '26' }, TODAY), /Year must look like/);
  assert.throws(() => V.parseItem({ title: 'x', scope: 'year', category: 'cars' }, TODAY), /Category must be one of/);
  assert.equal(V.parseItem({ title: 'x', scope: 'year' }, TODAY).category, 'other');
});

test('bucket validator: list query', () => {
  const q = V.parseList({ scope: 'year' }, TODAY);
  assert.deepEqual([q.scope, q.period, q.status, q.category], ['year', '2026', 'all', 'all']);
  assert.equal(V.parseList({}, TODAY).scope, 'month');
  assert.equal(V.parseList({ scope: 'lifetime' }, TODAY).period, null);
  assert.throws(() => V.parseList({ scope: 'month', status: 'nope' }, TODAY), /Status must be one of/);
});
