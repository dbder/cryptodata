import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { latestRow, REPORT_INTERVALS, parseIndicators, sizedStochRsi, withSized } from './src/report.js';

// Candle store written by KlineHistoryImportBitvavo / CryptoAnalysisBitvavo.
const KLINES_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../output/klines-bitvavo'
);

// Ledger of the user's own Bitvavo trades, written by PrivateInfoImportBitvavo (TradeCsvStore).
const TRADES_CSV = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../output/balance-bitvavo/trades.csv'
);

// Indicator selection of the Java analysis: a file next to the application overrides the resource.
const INDICATOR_FILES = ['../indicators', '../src/main/resources/nl/debo/cryptodata/indicators'].map((f) =>
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), f)
);

const INTERVAL_ORDER = ['1h', '2h', '4h', '6h', '8h', '12h', '1d', '2d', '1W', '1M'];
const MINUTE_STORE_INTERVALS = ['30m', '15m', '5m', '1m'];
const BITVAVO_INTERVALS = ['1m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d', '1W', '1M'];
const BITVAVO_CANDLES_URL = 'https://api.bitvavo.com/v2';

// Coin names ("BTC" → "Bitcoin") come from Bitvavo's public asset list, like the Java report
// (BitvavoClient.getMarketsAsync). Fetched at most once an hour; the last answer is kept on disk so
// the names are there offline too, and a coin without a name entry shows its ticker.
const ASSETS_URL = 'https://api.bitvavo.com/v2/assets';
const NAMES_CACHE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../output/bitvavo-asset-names.json');
const NAMES_TTL_MS = 60 * 60 * 1000;

// An interval the store does not hold itself is merged from the base interval of its unit on request
// (mirrors the Java DerivedInterval): `3h` is every three consecutive 1h candles taken together, `2d`
// two 1d candles, `2W` two 1W candles. Only `2d` is also listed as a timeframe of its own
// (/api/markets); the others serve the second Stoch RSI, which can run on any multiple.
const LISTED_DERIVED = ['2d'];
const BASE_OF_UNIT = { h: '1h', d: '1d', W: '1W', M: '1M' };

/** Store file and merge factor for a market/interval: its own file when the store has it, else its unit's base file; null without either. */
function sourceOf(market, interval) {
  const own = path.join(KLINES_DIR, `${market}_${interval}.csv`);
  if (fs.existsSync(own)) return { file: own, factor: 1 };
  const minute = /^(\d+)m$/.exec(interval);
  if (minute && Number(minute[1]) > 1) {
    for (const candidate of MINUTE_STORE_INTERVALS) {
      const sourceMinutes = Number(candidate.slice(0, -1));
      if (sourceMinutes >= Number(minute[1]) || Number(minute[1]) % sourceMinutes !== 0) continue;
      const file = path.join(KLINES_DIR, `${market}_${candidate}.csv`);
      if (fs.existsSync(file)) return { file, factor: Number(minute[1]) / sourceMinutes };
    }
  }
  const m = /^(\d+)([hdWM])$/.exec(interval);
  if (!m || Number(m[1]) < 1) return null;
  const base = path.join(KLINES_DIR, `${market}_${BASE_OF_UNIT[m[2]]}.csv`);
  return fs.existsSync(base) ? { file: base, factor: Number(m[1]) } : null;
}

/** The candles of a source: read as they are, or merged `factor` at a time. */
function loadCandles({ file, factor }) {
  const candles = readCandles(file);
  return factor === 1 ? candles : derive(candles, factor);
}

/** Parses a store CSV into candles, oldest first. */
function readCandles(file) {
  const candles = [];
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line || line.startsWith('openTime')) continue;
    const [openTime, open, high, low, close, volume, closeTime] = line.split(',');
    candles.push({
      openTime: Number(openTime),
      open: Number(open),
      high: Number(high),
      low: Number(low),
      close: Number(close),
      volume: Number(volume),
      closeTime: Number(closeTime),
    });
  }
  // A store file can hold a candle twice (an import appended an overlapping window); keep the
  // newest copy and put the series in time order.
  const byOpen = new Map();
  for (const c of candles) byOpen.set(c.openTime, c);
  return [...byOpen.values()].sort((a, b) => a.openTime - b.openTime);
}

/**
 * Merges `factor` consecutive base candles into one: open of the first, close of the last, the
 * group's high/low, volumes summed. Groups are counted back from the newest closed base candle so
 * the last derived candle is always complete; a still-open candle and the incomplete group at the
 * old end are dropped. Same rules as the Java DerivedInterval, so the chart matches the report.
 */
function derive(base, factor, now = Date.now()) {
  const closed = base.filter((c) => c.closeTime <= now);
  const out = [];
  for (let start = closed.length % factor; start + factor <= closed.length; start += factor) {
    const group = closed.slice(start, start + factor);
    out.push({
      openTime: group[0].openTime,
      open: group[0].open,
      high: Math.max(...group.map((c) => c.high)),
      low: Math.min(...group.map((c) => c.low)),
      close: group.at(-1).close,
      volume: group.reduce((sum, c) => sum + c.volume, 0),
      closeTime: group.at(-1).closeTime,
    });
  }
  return out;
}

const bitvavoCache = new Map();
const bitvavoInflight = new Map();
const BITVAVO_CONCURRENCY = 4;
let bitvavoActive = 0;
const bitvavoWaiters = [];
let bitvavoRate = { limit: 900, remaining: 900, resetAt: Date.now() + 60_000 };
let bitvavoOfflineUntil = 0;

function closeTime(openTime, interval) {
  const match = /^(\d+)([mhdWM])$/.exec(interval);
  const amount = Number(match[1]);
  const unit = match[2];
  if (unit === 'M') {
    const date = new Date(openTime);
    date.setUTCMonth(date.getUTCMonth() + amount);
    return date.getTime() - 1;
  }
  const duration = { m: 60_000, h: 3_600_000, d: 86_400_000, W: 7 * 86_400_000 }[unit] * amount;
  return openTime + duration - 1;
}

function nextClose(interval, now) {
  const match = /^(\d+)([mhdWM])$/.exec(interval);
  const amount = Number(match[1]);
  const unit = match[2];
  if (unit === 'M') {
    const open = new Date(now);
    open.setUTCDate(1);
    open.setUTCHours(0, 0, 0, 0);
    open.setUTCMonth(open.getUTCMonth() + amount);
    return open.getTime();
  }
  const duration = { m: 60_000, h: 3_600_000, d: 86_400_000, W: 7 * 86_400_000 }[unit] * amount;
  if (unit === 'W') {
    const monday = new Date(now);
    monday.setUTCHours(0, 0, 0, 0);
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    return monday.getTime() + duration;
  }
  return (Math.floor(now / duration) + 1) * duration;
}

function rateResetTime(header, now) {
  const value = Number(header);
  if (!Number.isFinite(value)) return now + 60_000;
  if (value > 1e12) return value;
  if (value > 1e9) return value * 1000;
  return now + Math.max(1, value) * 1000;
}

async function acquireBitvavoSlot() {
  if (bitvavoActive >= BITVAVO_CONCURRENCY) await new Promise((resolve) => bitvavoWaiters.push(resolve));
  bitvavoActive++;
}

function releaseBitvavoSlot() {
  bitvavoActive--;
  bitvavoWaiters.shift()?.();
}

async function waitForBitvavoBudget() {
  while (true) {
    const now = Date.now();
    if (bitvavoRate.resetAt <= now) bitvavoRate = { ...bitvavoRate, remaining: bitvavoRate.limit, resetAt: now + 60_000 };
    if (bitvavoRate.remaining > 0) {
      bitvavoRate.remaining--;
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, Math.max(1, bitvavoRate.resetAt - now)));
  }
}

function syncBitvavoBudget(headers) {
  const now = Date.now();
  const limit = Number(headers.get('bitvavo-ratelimit-limit'));
  const remaining = Number(headers.get('bitvavo-ratelimit-remaining'));
  if (Number.isFinite(limit) || Number.isFinite(remaining)) {
    bitvavoRate = {
      limit: Number.isFinite(limit) ? limit : bitvavoRate.limit,
      remaining: Number.isFinite(remaining) ? remaining : bitvavoRate.remaining,
      resetAt: rateResetTime(headers.get('bitvavo-ratelimit-resetat') ?? headers.get('bitvavo-ratelimit-reset'), now),
    };
  }
}

function apiSourceFor(interval) {
  if (BITVAVO_INTERVALS.includes(interval)) return { interval, factor: 1 };
  const match = /^(\d+)([mhdWM])$/.exec(interval);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2];
  const candidates = BITVAVO_INTERVALS.filter((candidate) => candidate.endsWith(unit))
    .map((candidate) => ({ interval: candidate, amount: Number(candidate.slice(0, -1)) }))
    .filter((candidate) => candidate.amount < amount && amount % candidate.amount === 0)
    .sort((a, b) => b.amount - a.amount);
  return candidates.length ? { interval: candidates[0].interval, factor: amount / candidates[0].amount } : null;
}

async function bitvavoCandles(market, interval, now = Date.now()) {
  const key = `${market}|${interval}`;
  const cached = bitvavoCache.get(key);
  if (cached && cached.expiresAt > now) return cached.candles;
  if (bitvavoInflight.has(key)) return bitvavoInflight.get(key);
  if (bitvavoOfflineUntil > now) throw new Error('Bitvavo API temporarily unavailable');

  const promise = (async () => {
    await acquireBitvavoSlot();
    try {
      await waitForBitvavoBudget();
      const url = new URL(`${BITVAVO_CANDLES_URL}/${market}/candles`);
      url.searchParams.set('interval', interval);
      url.searchParams.set('limit', '200');
      const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      syncBitvavoBudget(response.headers);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.json();
      const candles = body.map(([openTime, open, high, low, close, volume]) => ({
        openTime: Number(openTime), open: Number(open), high: Number(high), low: Number(low),
        close: Number(close), volume: Number(volume), closeTime: closeTime(Number(openTime), interval),
      })).sort((a, b) => a.openTime - b.openTime);
      bitvavoOfflineUntil = 0;
      bitvavoCache.set(key, { candles, expiresAt: nextClose(interval, now) });
      return candles;
    } catch (error) {
      if (/fetch failed|network|socket|ECONN|ENOTFOUND/i.test(error.message)) bitvavoOfflineUntil = Date.now() + 30_000;
      throw error;
    } finally {
      releaseBitvavoSlot();
    }
  })();
  bitvavoInflight.set(key, promise);
  try {
    return await promise;
  } finally {
    bitvavoInflight.delete(key);
  }
}

async function bitvavoSizedCandles(market, interval, now) {
  const source = apiSourceFor(interval);
  if (!source) throw new Error(`Bitvavo has no finer candle interval for ${interval}`);
  const base = await bitvavoCandles(market, source.interval, now);
  return {
    candles: source.factor === 1 ? base : derive(base, source.factor, now),
    source: `Bitvavo API ${source.interval}${source.factor > 1 ? ` (merged ×${source.factor})` : ''}`,
  };
}

async function sizedCandles(market, interval, now) {
  const stored = sourceOf(market, interval);
  if (stored) {
    return {
      candles: loadCandles(stored),
      source: `${path.basename(stored.file)}${stored.factor > 1 ? ` (merged ×${stored.factor})` : ''}`,
    };
  }
  return bitvavoSizedCandles(market, interval, now);
}

let namesCache = null;   // { fetchedAt, names: { BTC: 'Bitcoin', … } }

/** Asset symbol → full name, from Bitvavo (fresh within the TTL), else the disk copy, else {}. */
async function assetNames() {
  if (namesCache && Date.now() - namesCache.fetchedAt < NAMES_TTL_MS) return namesCache.names;
  try {
    const r = await fetch(ASSETS_URL);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const names = Object.fromEntries((await r.json()).filter((a) => a.symbol && a.name).map((a) => [a.symbol, a.name]));
    namesCache = { fetchedAt: Date.now(), names };
    fs.writeFileSync(NAMES_CACHE, JSON.stringify(names, null, 1));
  } catch (e) {
    console.warn(`[names] Bitvavo assets not fetched (${e.message}); using the cached names`);
    if (!namesCache) {
      const names = fs.existsSync(NAMES_CACHE) ? JSON.parse(fs.readFileSync(NAMES_CACHE, 'utf8')) : {};
      namesCache = { fetchedAt: 0, names };   // fetchedAt 0: try Bitvavo again on the next request
    }
  }
  return namesCache.names;
}

/** Coin name of a market: "BTC-EUR" → "Bitcoin", or the base ticker when unknown. */
const nameOf = (names, market) => names[market.split('-')[0]] ?? market.split('-')[0];

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

/** Serves the local CSV candle store as JSON on /api/* (dev server and `vite preview`). */
function klineApi() {
  return {
    name: 'kline-api',
    configureServer: (server) => mount(server.middlewares),
    configurePreviewServer: (server) => mount(server.middlewares),
  };
}

function mount(middlewares) {
  middlewares.use('/api/markets', async (req, res) => {
        if (!fs.existsSync(KLINES_DIR)) {
          return json(res, 404, { error: `candle store not found: ${KLINES_DIR}` });
        }
        const names = await assetNames();
        const markets = {};
        for (const file of fs.readdirSync(KLINES_DIR)) {
          const m = /^(.+)_([^_]+)\.csv$/.exec(file);
          if (!m) continue;
          (markets[m[1]] ??= []).push(m[2]);
        }
        // A market with the base interval in store also offers the listed intervals derived from it.
        for (const intervals of Object.values(markets)) {
          for (const name of LISTED_DERIVED) {
            if (intervals.includes(BASE_OF_UNIT[name.at(-1)]) && !intervals.includes(name)) intervals.push(name);
          }
        }
        const list = Object.keys(markets)
          .sort()
          .map((market) => ({
            market,
            name: nameOf(names, market),
            intervals: markets[market].sort(
              (a, b) => INTERVAL_ORDER.indexOf(a) - INTERVAL_ORDER.indexOf(b)
            ),
          }));
        json(res, 200, list);
      });

  middlewares.use('/api/klines', (req, res) => {
        const url = new URL(req.url, 'http://localhost');
        const market = url.searchParams.get('market') ?? '';
        const interval = url.searchParams.get('interval') ?? '';
        if (!/^[A-Z0-9]+-[A-Z0-9]+$/.test(market) || !/^[0-9]+[mhdWM]$/.test(interval)) {
          return json(res, 400, { error: 'bad market or interval' });
        }
        const src = sourceOf(market, interval);
        if (!src) {
          return json(res, 404, { error: `no candles for ${market} ${interval}` });
        }
        json(res, 200, loadCandles(src));
      });

  // The report rows (what CryptoAnalysisBitvavo writes to the XLSX), computed from the store on
  // request: every market × REPORT_INTERVALS. Rows are cached per source file until it changes, so
  // the first call does the work and later ones are instant.
  middlewares.use('/api/report', async (req, res) => {
        if (!fs.existsSync(KLINES_DIR)) {
          return json(res, 404, { error: `candle store not found: ${KLINES_DIR}` });
        }
        const names = await assetNames();
        const { parts, ignored } = readIndicators();
        const indicators = new Set(parts.filter((part) => typeof part === 'string'));
        const sizedParts = parts.filter((part) => typeof part !== 'string');
        const indicatorKey = [...indicators].sort().join(',');
        const markets = [...new Set(fs.readdirSync(KLINES_DIR).map((f) => /^(.+)_[^_]+\.csv$/.exec(f)?.[1]).filter(Boolean))].sort();
        const sizedByMarket = new Map();
        const missing = new Map(sizedParts.map((part) => [`stochRsi@${part.interval}`, []]));
        const failures = new Map(sizedParts.map((part) => [`stochRsi@${part.interval}`, new Set()]));
        await Promise.all(markets.map(async (market) => {
          const values = {};
          for (const part of sizedParts) {
            const key = `stochRsi@${part.interval}`;
            try {
              let { candles, source } = await sizedCandles(market, part.interval, Date.now());
              let result = sizedStochRsi(candles);
              if (!result && !source.startsWith('Bitvavo API ')) {
                ({ candles, source } = await bitvavoSizedCandles(market, part.interval, Date.now()));
                result = sizedStochRsi(candles);
              }
              values[key] = result ? { ...result, source } : null;
            } catch (error) {
              values[key] = null;
              failures.get(key).add(error.message);
            }
            if (!values[key]) missing.get(key).push(market);
          }
          sizedByMarket.set(market, values);
        }));
        const rows = [];
        for (const market of markets) {
          for (const interval of REPORT_INTERVALS) {
            const row = reportRow(market, interval, indicators, indicatorKey);
            if (row) rows.push({ ...withSized(row, sizedByMarket.get(market) ?? {}), name: nameOf(names, market) });
          }
        }
        const notes = {
          ignored,
          missing: sizedParts.map((part) => ({
            label: `STOCH-RSI ${part.size}`,
            coins: missing.get(`stochRsi@${part.interval}`),
          })).filter((entry) => entry.coins.length),
          errors: sizedParts.map((part) => ({
            label: `STOCH-RSI ${part.size}`,
            messages: [...failures.get(`stochRsi@${part.interval}`)],
          })).filter((entry) => entry.messages.length),
        };
        json(res, 200, { intervals: REPORT_INTERVALS, indicators: parts, notes, generatedAt: Date.now(), rows });
      });

  // The user's own trades (all markets), oldest first; [] when the ledger does not exist yet.
  middlewares.use('/api/trades', (req, res) => {
        if (!fs.existsSync(TRADES_CSV)) return json(res, 200, []);
        const trades = [];
        for (const line of fs.readFileSync(TRADES_CSV, 'utf8').split(/\r?\n/)) {
          if (!line || line.startsWith('timestamp')) continue;
          const [timestamp, market, id, side, amount, price, fee, feeCurrency] = line.split(',');
          trades.push({
            time: Number(timestamp), market, id, side,
            amount: Number(amount), price: Number(price), fee: Number(fee), feeCurrency,
          });
        }
        trades.sort((a, b) => a.time - b.time);
        json(res, 200, trades);
      });
}

function readIndicators() {
  const file = INDICATOR_FILES.find((f) => fs.existsSync(f));
  return parseIndicators(file ? fs.readFileSync(file, 'utf8') : '');
}

// "market|interval" → { mtimeMs, indicatorKey, row } so a report request only recomputes what changed.
const reportCache = new Map();

/** The report row of one market/interval, or null when the store has no (or not enough) candles for it. */
function reportRow(market, interval, indicators, indicatorKey) {
  const src = sourceOf(market, interval);
  if (!src) return null;
  const mtimeMs = fs.statSync(src.file).mtimeMs;
  const key = `${market}|${interval}`;
  const hit = reportCache.get(key);
  if (hit && hit.mtimeMs === mtimeMs && hit.indicatorKey === indicatorKey) return hit.row;
  const row = latestRow(market, interval, loadCandles(src), indicators);
  reportCache.set(key, { mtimeMs, indicatorKey, row });
  return row;
}

export default defineConfig({
  plugins: [react(), klineApi()],
  server: { port: 5173, open: true },
});
