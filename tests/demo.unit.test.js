require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../services/demoMath');
const V = require('../validators/demo.validator');

test('buy by amount: you pay exactly the amount and get floor(amount / price) coins', () => {
  const p = M.planBuy({ amount: 40, price: 100000 });
  assert.equal(p.cost, 40); assert.equal(p.quantity, 0.0004);
  const s = M.planBuy({ amount: 10, price: 0.00001234 });             // tiny-price coin: lots of units, no float noise
  assert.equal(s.cost, 10); assert.equal(s.quantity, Math.floor((10 / 0.00001234) * 1e8 + 1e-4) / 1e8);
  assert.equal(M.planBuy({ amount: 100, price: 0.1 }).quantity, 1000); // 100/0.1 = 1000.0000000000001 in floats
});

test('buy by quantity: cost = quantity x price; dust and nonsense are refused', () => {
  assert.equal(M.planBuy({ quantity: 2, price: 4000 }).cost, 8000);
  assert.throws(() => M.planBuy({ amount: 0.5, price: 100 }), /minimum demo trade/);
  assert.throws(() => M.planBuy({ amount: 5, price: 0 }), /No valid price/);
  assert.throws(() => M.planBuy({ amount: 5, price: 1e12 }), /too small/);
});

test('sell: profit, loss, percent return and the proportional cost of a partial sale', () => {
  const pos = { quantity: 0.0004, invested: 40 };
  const full = M.planSell({ position: pos, all: true, price: 120000 });
  assert.equal(full.full, true); assert.equal(full.proceeds, 48); assert.equal(full.pnl, 8); assert.equal(full.pnlPct, 20);
  const half = M.planSell({ position: pos, quantity: 0.0002, price: 120000 });
  assert.equal(half.full, false); assert.equal(half.proceeds, 24); assert.equal(half.costPart, 20); assert.equal(half.pnl, 4);
  assert.equal(half.remainingQuantity, 0.0002); assert.equal(half.remainingInvested, 20);
  const loss = M.planSell({ position: pos, all: true, price: 80000 });
  assert.equal(loss.pnl, -8); assert.equal(loss.pnlPct, -20);
  assert.equal(M.planSell({ position: pos, quantity: 0.0004, price: 100000 }).full, true, 'selling everything by typing the full quantity closes it');
  assert.throws(() => M.planSell({ position: pos, quantity: 0.0005, price: 1 }), /only hold/);
  assert.throws(() => M.planSell({ position: pos, quantity: 0, price: 1 }), /how much/);
});

test('three partial sells add up to exactly the cost: no cents are created or lost', () => {
  let pos = { quantity: 3, invested: 100 }; let cost = 0; let pnl = 0;
  for (const q of [1, 1]) { const s = M.planSell({ position: pos, quantity: q, price: 40 }); cost += s.costPart; pnl += s.pnl; pos = { quantity: s.remainingQuantity, invested: s.remainingInvested }; }
  const last = M.planSell({ position: pos, all: true, price: 40 }); cost += last.costPart; pnl += last.pnl;
  assert.ok(Math.abs(cost - 100) < 1e-9); assert.ok(Math.abs(pnl - (120 - 100)) < 1e-9);
});

test('live value of an open trade; unknown price gives nulls', () => {
  assert.deepEqual(M.liveValue({ quantity: 2, invested: 100 }, 45), { value: 90, pnl: -10, pnlPct: -10 });
  assert.deepEqual(M.liveValue({ quantity: 2, invested: 100 }, null), { value: null, pnl: null, pnlPct: null });
});

test('micro-dollar cash never drifts', () => {
  let m = M.toMicro(100); for (let i = 0; i < 1000; i++) m -= M.toMicro(0.1);
  assert.equal(M.fromMicro(m), 0);
});

test('validators: exactly one of amount/quantity, sane coin ids, 8-decimal quantities, profit/loss implies closed', () => {
  assert.throws(() => V.parseBuy({ coinId: 'bitcoin' }), /either an amount/);
  assert.throws(() => V.parseBuy({ coinId: 'bitcoin', amount: 5, quantity: 1 }), /either an amount/);
  assert.throws(() => V.parseBuy({ coinId: '../etc', amount: 5 }), /Choose a coin/);
  assert.throws(() => V.parseBuy({ coinId: 'bitcoin', amount: '5.123' }), /2 decimal/);
  assert.throws(() => V.parseBuy({ coinId: 'bitcoin', quantity: 0.123456789 }), /8 decimal/);
  assert.throws(() => V.parseBuy({ coinId: 'bitcoin', quantity: -1 }), /greater than zero/);
  assert.deepEqual(V.parseBuy({ coinId: 'bitcoin', amount: '25' }), { coinId: 'bitcoin', amount: 25, quantity: null });
  assert.deepEqual(V.parseSell({ all: true }), { all: true, quantity: null });
  assert.throws(() => V.parseSell({}), /greater than zero/);
  assert.equal(V.parseTradeList({ status: 'open', result: 'loss' }).status, 'closed');
  assert.throws(() => V.parseDeposit({ amount: 0 }), /greater than zero/);
  assert.throws(() => V.parseDeposit({ amount: 2_000_000 }), /too large/);
});
