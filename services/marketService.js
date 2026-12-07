/**
 * Live prices for Demo Trading, from CoinGecko.
 *  - ONE call to /coins/markets returns the top 100 coins with price, icon, rank, market cap and 24h change.
 *  - Coins you hold that fell out of the top 100 are priced with one /simple/price call.
 *  - The API key stays on the server (header x-cg-demo-api-key); the browser only ever talks to our API.
 *  - Results are cached in memory, so the "Update" button can never exhaust CoinGecko's rate limit.
 */
const env = require('../config/env');
const ApiError = require('../utils/ApiError');

const TTL_MS = 60 * 1000;            // a normal page load re-uses data younger than this
const MIN_REFRESH_MS = 15 * 1000;    // the Update button cannot hit CoinGecko more often than this
const TRADE_MAX_AGE_MS = 90 * 1000;  // a buy/sell executes only at a price at most this old (refetched otherwise)
const HARD_MAX_AGE_MS = 5 * 60 * 1000; // never trade on data older than this, even if CoinGecko is down
const TIMEOUT_MS = 9000;

const cache = { at: 0, coins: [], byId: new Map(), extra: new Map(), error: '' };
let inflight = null;

const num = (x) => { const n = Number(x); return Number.isFinite(n) ? n : null; };
const headers = () => ({ accept: 'application/json', ...(env.coingecko.apiKey ? { 'x-cg-demo-api-key': env.coingecko.apiKey } : {}) });

async function getJson(path) {
  let res;
  try { res = await fetch(env.coingecko.apiBase + path, { headers: headers(), signal: AbortSignal.timeout(TIMEOUT_MS) }); }
  catch { throw new Error('network'); }
  if (res.status === 429) throw new Error('rate');
  if (!res.ok) throw new Error(`http ${res.status}`);
  try { return await res.json(); } catch { throw new Error('json'); }
}

function mapCoin(c) {
  const price = num(c && c.current_price);
  if (!c || typeof c.id !== 'string' || !(price > 0)) return null;
  return {
    id: c.id, symbol: String(c.symbol || '').toUpperCase(), name: String(c.name || c.id), image: typeof c.image === 'string' ? c.image : '',
    price, change24h: num(c.price_change_percentage_24h), marketCap: num(c.market_cap), volume: num(c.total_volume), rank: num(c.market_cap_rank),
  };
}

/** Downloads the top 100 (+ the given extra ids) and replaces the cache. Concurrent callers share one request. */
function download(extraIds = []) {
  if (inflight) return inflight;
  inflight = (async () => {
    const list = await getJson('/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1&sparkline=false&price_change_percentage=24h');
    const coins = (Array.isArray(list) ? list : []).map(mapCoin).filter(Boolean);
    if (!coins.length) throw new Error('empty');
    const byId = new Map(coins.map((c) => [c.id, c]));
    const extra = new Map();
    const missing = [...new Set(extraIds)].filter((id) => !byId.has(id)).slice(0, 50);
    if (missing.length) {
      try {
        const r = await getJson(`/simple/price?ids=${encodeURIComponent(missing.join(','))}&vs_currencies=usd&include_24hr_change=true`);
        for (const id of missing) { const p = num(r && r[id] && r[id].usd); if (p > 0) extra.set(id, { price: p, change24h: num(r[id].usd_24h_change) }); }
      } catch { /* the top 100 is enough; those coins just keep their last known price */ }
    }
    for (const [id, v] of cache.extra) if (!extra.has(id) && missing.includes(id)) extra.set(id, v); // keep an older price rather than none
    Object.assign(cache, { at: Date.now(), coins, byId, extra, error: '' });
  })().finally(() => { inflight = null; });
  return inflight;
}

const failMessage = (e) => (e && e.message === 'rate'
  ? 'CoinGecko is limiting requests right now. Please wait a minute and try again.'
  : 'Live prices are unavailable right now. Please try again in a moment.');

/**
 * The data behind the Market tab. `refresh` = the user pressed Update (throttled to MIN_REFRESH_MS).
 * Returns the freshest data we have; if CoinGecko fails but we still hold older data, that is returned with stale = true.
 */
async function snapshot({ refresh = false, extraIds = [] } = {}) {
  const age = Date.now() - cache.at;
  const empty = !cache.coins.length;
  const lacking = extraIds.some((id) => !cache.byId.has(id) && !cache.extra.has(id));
  const tooSoon = !empty && age < MIN_REFRESH_MS; // protects the CoinGecko rate limit from repeated Update clicks
  const need = empty || age > TTL_MS || (!tooSoon && (refresh || lacking));
  let stale = false; let message = '';
  if (need) {
    try { await download(extraIds); } catch (e) {
      if (empty) throw new ApiError(503, failMessage(e), 'MARKET_UNAVAILABLE');
      stale = true; message = failMessage(e);
    }
  }
  const extra = {};
  for (const id of extraIds) if (!cache.byId.has(id) && cache.extra.has(id)) extra[id] = cache.extra.get(id);
  return { coins: cache.coins, extra, updatedAt: new Date(cache.at).toISOString(), stale, throttled: !!refresh && tooSoon && !need, message, source: 'CoinGecko' };
}

/**
 * The price a trade is executed at. Always server-side, never taken from the browser.
 * `top100Only` (buying) restricts to listed coins; selling accepts any coin the user already holds.
 */
async function quote(coinId, { top100Only = false } = {}) {
  const find = () => cache.byId.get(coinId) || (top100Only ? null : (cache.extra.has(coinId) ? { id: coinId, ...cache.extra.get(coinId) } : null));
  if (!cache.coins.length || Date.now() - cache.at > TRADE_MAX_AGE_MS || (!find() && !top100Only && Date.now() - cache.at > 5000)) {
    try { await download(top100Only ? [] : [coinId]); } catch (e) {
      if (!cache.coins.length || Date.now() - cache.at > HARD_MAX_AGE_MS) throw new ApiError(503, failMessage(e), 'MARKET_UNAVAILABLE');
    }
  }
  const c = find();
  if (!c) throw new ApiError(top100Only ? 400 : 503, top100Only ? 'This coin is not in the top 100 list, so it cannot be bought.' : 'No live price is available for this coin right now. Try again in a moment.', top100Only ? 'VALIDATION' : 'MARKET_UNAVAILABLE');
  return { id: c.id, price: c.price, at: new Date(cache.at).toISOString(), coin: cache.byId.get(coinId) || null };
}

const _reset = () => { Object.assign(cache, { at: 0, coins: [], byId: new Map(), extra: new Map(), error: '' }); inflight = null; }; // tests only
module.exports = { snapshot, quote, _reset, TTL_MS, MIN_REFRESH_MS };
