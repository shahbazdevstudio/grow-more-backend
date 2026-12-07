// A tiny fake of the CoinGecko API (markets + simple/price), so tests never touch the real service.
const http = require('http');

const COINS = [
  ['bitcoin', 'btc', 'Bitcoin', 100000], ['ethereum', 'eth', 'Ethereum', 4000], ['tether', 'usdt', 'Tether', 1],
  ['dogecoin', 'doge', 'Dogecoin', 0.25], ['shiba-inu', 'shib', 'Shiba Inu', 0.00001234],
];

async function startCoinGeckoStub() {
  const prices = new Map(COINS.map(([id, , , p]) => [id, p]));
  const outOfTop = new Map([['old-coin', 2.5]]);       // priced by /simple/price only (fell out of the top 100)
  const calls = { markets: 0, simple: 0, keys: [] };
  const mode = { fail: 0, rate: false };               // fail: next N calls answer 500; rate: answer 429
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    calls.keys.push(req.headers['x-cg-demo-api-key'] || null);
    if (mode.rate) return send(429, { status: { error_code: 429 } });
    if (mode.fail > 0) { mode.fail -= 1; return send(500, { error: 'boom' }); }
    if (u.pathname === '/api/v3/coins/markets') {
      calls.markets += 1;
      return send(200, COINS.map(([id, sym, name], i) => ({ id, symbol: sym, name, image: `https://coin-images.coingecko.com/coins/images/${i + 1}/large/${id}.png`, current_price: prices.get(id), market_cap: 1e9 * (10 - i), market_cap_rank: i + 1, total_volume: 5e8, price_change_percentage_24h: i % 2 ? -1.5 : 2.25 })));
    }
    if (u.pathname === '/api/v3/simple/price') {
      calls.simple += 1;
      const out = {}; for (const id of (u.searchParams.get('ids') || '').split(',')) if (outOfTop.has(id)) out[id] = { usd: outOfTop.get(id), usd_24h_change: 0.5 };
      return send(200, out);
    }
    send(404, { error: 'not found' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  Object.assign(process.env, { COINGECKO_API_BASE: `http://127.0.0.1:${port}/api/v3`, COINGECKO_API_KEY: 'CG-test-key' });
  return { calls, mode, setPrice: (id, p) => (id === 'old-coin' ? outOfTop.set(id, p) : prices.set(id, p)), stop: () => new Promise((r) => server.close(r)) };
}
module.exports = { startCoinGeckoStub };
