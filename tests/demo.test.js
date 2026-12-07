const { startCoinGeckoStub } = require('./coingeckoStub');
const H = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');

let cg, ctx, c, other, market;
const fresh = () => market._reset();                         // forget cached prices so the next call asks the (fake) CoinGecko again
const buy = (body) => c.post('/demo/trades/buy', body);
const sell = (id, body) => c.post(`/demo/trades/${id}/sell`, body);
const port = async () => (await c.get('/demo/portfolio')).data;
const bal = async () => (await port()).wallet.balance;

test.before(async () => {
  cg = await startCoinGeckoStub();                           // must run BEFORE the app loads its config
  ctx = await H.boot('growmore_t_demo');
  market = require('../services/marketService');
  await H.createOwner('1234'); c = await H.signedIn(ctx.base, '1234');
  const { User } = ctx.models; const jwt = require('jsonwebtoken'); const env = require('../config/env');
  const u2 = await User.create({ pinHash: 'x', displayName: 'Other' });
  other = new H.Client(ctx.base); other.cookie = 'gm_token=' + jwt.sign({ sub: String(u2._id), tv: 0, st: Math.floor(Date.now() / 1000) }, env.jwtSecret, { algorithm: 'HS256', expiresIn: '1h' });
});
test.after(async () => { await cg.stop(); await ctx.stop(); });

test('every demo route needs an unlocked session', async () => {
  const anon = new H.Client(ctx.base);
  for (const [m, p] of [['get', '/demo/market'], ['get', '/demo/portfolio'], ['get', '/demo/trades'], ['post', '/demo/trades/buy'], ['post', '/demo/wallet/deposit'], ['post', '/demo/reset']]) {
    assert.equal((await anon[m](p, {})).status, 401, p);
  }
});

test('a new demo account starts with $100, no trades, zero everything', async () => {
  const p = await port();
  assert.equal(p.wallet.balance, 100); assert.equal(p.wallet.startingBalance, 100); assert.equal(p.wallet.deposited, 0);
  assert.deepEqual(p.counts, { total: 0, open: 0, closed: 0 }); assert.equal(p.positions.length, 0); assert.equal(p.realized.pnl, 0); assert.equal(p.realized.winRate, null);
});

test('market: coins with icons and prices come from CoinGecko, the API key is sent as a header only, and Update is throttled', async () => {
  fresh();
  const r = await c.get('/demo/market');
  assert.equal(r.status, 200); assert.equal(r.data.coins.length, 5);
  const btc = r.data.coins[0];
  assert.deepEqual([btc.id, btc.symbol, btc.name, btc.price, btc.rank], ['bitcoin', 'BTC', 'Bitcoin', 100000, 1]);
  assert.match(btc.image, /^https:\/\/coin-images\.coingecko\.com\//); assert.equal(btc.change24h, 2.25);
  assert.ok(cg.calls.keys.every((k) => k === 'CG-test-key'));
  const n = cg.calls.markets;
  const again = await c.get('/demo/market?refresh=true');                // pressed Update straight away: served from cache
  assert.equal(again.data.throttled, true); assert.equal(cg.calls.markets, n);
  assert.equal((await c.get('/demo/market')).data.throttled, false);
});

test('market: a stale cache is returned (stale: true) when CoinGecko fails; with no cache at all it is a clean 503', async () => {
  fresh(); cg.mode.rate = true;
  const none = await c.get('/demo/market');
  assert.equal(none.status, 503); assert.equal(none.data.code, 'MARKET_UNAVAILABLE'); assert.match(none.data.error, /limiting/);
  cg.mode.rate = false; assert.equal((await c.get('/demo/market')).status, 200);
  cg.mode.fail = 1; market._reset(); await c.get('/demo/market'); // refill
  cg.mode.fail = 0;
});

test('buy by amount uses the SERVER price, takes exactly that cash and opens an active trade', async () => {
  fresh();
  const r = await buy({ coinId: 'bitcoin', amount: 40, price: 1 /* ignored: the browser never sets the price */ });
  assert.equal(r.status, 201); assert.equal(r.data.price, 100000);
  const t = r.data.trade;
  assert.deepEqual([t.symbol, t.status, t.quantity, t.buyPrice, t.invested], ['BTC', 'open', 0.0004, 100000, 40]);
  assert.equal(r.data.wallet.balance, 60); assert.equal(await bal(), 60);
  const p = await port(); assert.deepEqual(p.counts, { total: 1, open: 1, closed: 0 }); assert.equal(p.positions[0].image.startsWith('https://coin-images'), true);
});

test('buy by quantity; not enough cash is refused and changes nothing; coins outside the top 100 cannot be bought', async () => {
  assert.equal((await buy({ coinId: 'dogecoin', quantity: 40 })).status, 201);   // 40 x 0.25 = $10
  assert.equal(await bal(), 50);
  const broke = await buy({ coinId: 'ethereum', amount: 50.01 });
  assert.equal(broke.status, 409); assert.equal(broke.data.code, 'INSUFFICIENT_FUNDS'); assert.equal(broke.data.available, 50); assert.equal(await bal(), 50);
  const unknown = await buy({ coinId: 'old-coin', amount: 5 });
  assert.equal(unknown.status, 400); assert.equal((await buy({ coinId: 'bitcoin', amount: 0.5 })).status, 400, 'below the $1 minimum');
  assert.equal((await buy({ coinId: 'bitcoin' })).status, 400); assert.equal((await buy({ coinId: 'bitcoin', amount: 5, quantity: 1 })).status, 400);
  assert.equal(await bal(), 50);
});

test('two buys at the same moment can never spend more cash than exists', async () => {
  const [a, b] = await Promise.all([buy({ coinId: 'tether', amount: 40 }), buy({ coinId: 'tether', amount: 40 })]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409]);
  assert.equal(await bal(), 10);
});

test('partial sell: proportional cost, profit in the closed trade, the rest stays active, cash comes back', async () => {
  cg.setPrice('bitcoin', 120000); fresh();
  const open = (await port()).positions.find((p) => p.coinId === 'bitcoin');
  const r = await sell(open.id, { quantity: 0.0002 });
  assert.equal(r.status, 200); assert.equal(r.data.price, 120000);
  const t = r.data.trade;
  assert.deepEqual([t.status, t.quantity, t.buyPrice, t.sellPrice, t.invested, t.proceeds, t.pnl, t.pnlPct], ['closed', 0.0002, 100000, 120000, 20, 24, 4, 20]);
  assert.equal(r.data.wallet.balance, 34);
  const p = await port();
  const rest = p.positions.find((x) => x.coinId === 'bitcoin');
  assert.deepEqual([rest.quantity, rest.invested, rest.buyPrice], [0.0002, 20, 100000]);
  assert.deepEqual(p.counts, { total: 4, open: 3, closed: 1 }); assert.equal(p.realized.pnl, 4); assert.equal(p.realized.profit, 4); assert.equal(p.realized.loss, 0);
  assert.equal(p.realized.best.symbol, 'BTC');
});

test('full sell at a loss: negative P/L, loss total, win rate; selling twice or more than held is refused', async () => {
  cg.setPrice('dogecoin', 0.2); fresh();
  const doge = (await port()).positions.find((p) => p.coinId === 'dogecoin');
  assert.equal((await sell(doge.id, { quantity: 41 })).status, 409);
  const r = await sell(doge.id, { all: true });
  assert.equal(r.status, 200); assert.deepEqual([r.data.trade.proceeds, r.data.trade.pnl, r.data.trade.pnlPct], [8, -2, -20]);
  assert.equal((await sell(doge.id, { all: true })).status, 409, 'already closed');
  const p = await port();
  assert.equal(p.realized.loss, -2); assert.equal(p.realized.profit, 4); assert.equal(p.realized.pnl, 2);
  assert.deepEqual([p.realized.wins, p.realized.losses, p.realized.winRate], [1, 1, 50]);
  assert.equal(p.wallet.balance, 42);
  assert.deepEqual(p.coins.map((x) => x.id).sort(), ['bitcoin', 'dogecoin', 'tether']);
});

test('a coin that fell out of the top 100 can still be sold and is priced through /simple/price', async () => {
  const { DemoTrade } = ctx.models; const { User } = ctx.models; const u = await User.findOne().sort({ createdAt: 1 });
  const old = await DemoTrade.create({ user: u._id, coinId: 'old-coin', symbol: 'OLD', name: 'Old Coin', quantity: 4, buyPrice: 2, invested: 8 });
  fresh();
  const m = (await c.get('/demo/market')).data;
  assert.equal(m.extra['old-coin'].price, 2.5);
  const r = await sell(String(old._id), { all: true });
  assert.equal(r.status, 200); assert.equal(r.data.trade.pnl, 2); assert.equal(r.data.trade.proceeds, 10);
  assert.equal(await bal(), 52);
});

test('trade list: filters by status, coin, profit/loss and period, with paging; counts add up', async () => {
  const all = (await c.get('/demo/trades')).data;
  assert.equal(all.pagination.total, 5);
  assert.equal((await c.get('/demo/trades?status=open')).data.pagination.total, 2);
  assert.equal((await c.get('/demo/trades?status=closed')).data.pagination.total, 3);
  assert.equal((await c.get('/demo/trades?coin=bitcoin')).data.pagination.total, 2);
  const profit = (await c.get('/demo/trades?result=profit')).data.items; assert.ok(profit.length === 2 && profit.every((t) => t.pnl > 0 && t.status === 'closed'));
  const loss = (await c.get('/demo/trades?result=loss&status=open')).data.items; assert.ok(loss.length === 1 && loss[0].coinId === 'dogecoin', 'loss implies closed trades only');
  assert.equal((await c.get('/demo/trades?range=today')).data.pagination.total, 5);
  const p1 = (await c.get('/demo/trades?limit=2&page=1')).data; assert.equal(p1.items.length, 2); assert.equal(p1.pagination.pages, 3);
  assert.equal((await c.get('/demo/trades?status=bogus')).status, 400); assert.equal((await c.get('/demo/trades?coin=../x')).status, 400);
  const oldest = (await c.get('/demo/trades?sort=oldest')).data.items; assert.equal(oldest[0].coinId, 'bitcoin');
});

test('adding balance needs the PIN: wrong PIN counts as a failed attempt and adds nothing; right PIN adds; bad amounts are refused', async () => {
  const before = await bal();
  const bad = await c.post('/demo/wallet/deposit', { amount: 50, pin: '9999' });
  assert.equal(bad.status, 401); assert.equal(bad.data.code, 'BAD_PIN'); assert.equal(bad.data.attemptsLeft, 3); assert.equal(await bal(), before);
  assert.equal((await c.post('/demo/wallet/deposit', { amount: 50 })).status, 400, 'no PIN at all');
  assert.equal((await c.post('/demo/wallet/deposit', { amount: -5, pin: '1234' })).status, 400);
  assert.equal((await c.post('/demo/wallet/deposit', { amount: 5.555, pin: '1234' })).status, 400);
  const ok = await c.post('/demo/wallet/deposit', { amount: 50, pin: '1234' });
  assert.equal(ok.status, 200); assert.equal(ok.data.wallet.balance, before + 50); assert.equal(ok.data.wallet.deposited, 50); assert.equal(ok.data.wallet.funded, 150);
});

test('demo money is completely separate: real accounts, real Trading assets and ledger are untouched', async () => {
  assert.deepEqual((await c.get('/accounts')).data.accounts, []);
  assert.deepEqual((await c.get('/trading/assets')).data.assets, []);
  const s = (await c.get('/trading/summary')).data; assert.equal(s.trades, 0); assert.equal(s.realized, 0);
  assert.equal((await ctx.models.Transaction.countDocuments({})), 0);
});

test('another user sees nothing of this demo account and cannot sell or read its trades', async () => {
  const mine = (await port()).positions[0];
  const p = (await other.get('/demo/portfolio')).data;
  assert.equal(p.wallet.balance, 100); assert.equal(p.counts.total, 0);
  assert.equal((await other.get('/demo/trades')).data.pagination.total, 0);
  assert.equal((await other.post(`/demo/trades/${mine.id}/sell`, { all: true })).status, 404);
  assert.equal((await other.post('/demo/trades/buy', { coinId: 'bitcoin', amount: 10 })).status, 201);
  assert.equal((await port()).counts.total, 5, 'my account did not change');
});

test('reset needs the PIN and the exact confirmation; it restores $100 and removes every demo trade', async () => {
  assert.equal((await c.post('/demo/reset', { pin: '1234' })).status, 400);
  assert.equal((await c.post('/demo/reset', { pin: '0000', confirm: 'RESET DEMO' })).data.code, 'BAD_PIN');
  assert.equal((await port()).counts.total, 5);
  const r = await c.post('/demo/reset', { pin: '1234', confirm: 'RESET DEMO' });
  assert.equal(r.status, 200); assert.equal(r.data.removed, 5);
  const p = await port(); assert.equal(p.wallet.balance, 100); assert.equal(p.wallet.deposited, 0); assert.equal(p.wallet.resets, 1); assert.equal(p.counts.total, 0);
});

test('the all-data factory reset also clears the demo account', async () => {
  fresh(); assert.equal((await buy({ coinId: 'ethereum', amount: 30 })).status, 201);
  assert.equal((await c.post('/me/reset', { pin: '1234', confirm: 'RESET' })).status, 200);
  const p = await port(); assert.equal(p.wallet.balance, 100); assert.equal(p.counts.total, 0);
});

test('buying while CoinGecko is down and nothing is cached gives a clear 503 and takes no money', async () => {
  fresh(); cg.mode.fail = 5;
  const r = await buy({ coinId: 'bitcoin', amount: 10 });
  assert.equal(r.status, 503); assert.equal(r.data.code, 'MARKET_UNAVAILABLE'); assert.equal(await bal(), 100);
  cg.mode.fail = 0;
});
