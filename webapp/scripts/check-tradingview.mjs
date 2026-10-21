// Checks that our Stochastic RSI (indicators.js, 14/3/3 on RSI 14) gives the same values as
// TradingView's "Stoch RSI" on the same Bitvavo market, per timeframe.
//
//   node scripts/check-tradingview.mjs                      # BTC-EUR and ETH-EUR, every shared timeframe
//   node scripts/check-tradingview.mjs SOL-EUR --intervals 1h,4h,1d
//   npm run check:tv
//
// How: TradingView's public scanner returns, per symbol and timeframe, the Stoch RSI %K/%D and
// the close of the last *closed* bar (its `[1]` columns; the current bar is still moving, so two
// fetches never see the same tick of it). The script fetches the same market's candles from
// Bitvavo's public API, runs our indicator on them and compares the value of that same bar. The
// close is compared first, so a bar that rolled over between the two fetches is retried instead
// of reported. TradingView scales 0–100, we 0–1.
//
// Only the timeframes both sides offer are checked (1h, 2h, 4h, 1d, 1W, 1M). Multiples the webapp
// derives itself (3h, 5d, …) cannot be checked this way: TradingView's scanner has no such
// timeframes and, on a chart, its bars start at clock boundaries while ours are counted back from
// the newest closed base candle, so those bars are not the same by construction.
//
// What to expect (checked 2026-10-21): the hourly timeframes agree to 0.001 — the formula is the
// same. Daily and weekly agree to a few tenths: TradingView's daily history of a Bitvavo market
// differs slightly from Bitvavo's own daily candles (its RSI(14) on 1d is off by ~0.004 while
// 1h is identical to 1e-6), which the 14-bar stochastic window amplifies a little. Monthly bars
// often are not even the same bar: TradingView's monthly close is not Bitvavo's (nor any hourly
// close near the month end), so that timeframe is reported, not judged. Bitvavo's own candle sizes
// are consistent with each other (a 1d close is the 23:00 1h close, a 1M close the last day's).
//
// Verdict per timeframe: `exact` (≤ EXACT), `ok` (≤ TOLERANCE, the data difference above),
// `MISMATCH` beyond that. Exit code 1 when any timeframe mismatches.

import { stochRsiLines } from '../src/indicators.js';

const SCANNER = 'https://scanner.tradingview.com/crypto/scan';
const BITVAVO = 'https://api.bitvavo.com/v2';
// Our interval name → TradingView's scanner suffix ('' = daily, the scanner's default).
const TV_INTERVAL = { '1h': '|60', '2h': '|120', '4h': '|240', '1d': '', '1W': '|1W', '1M': '|1M' };
const CANDLES = 1440;         // Bitvavo's maximum per request; RSI's Wilder smoothing has long forgotten the start by then
const EXACT = 0.01;           // on TradingView's 0–100 scale: the same formula on the same data
const TOLERANCE = 0.5;        // what TradingView's slightly different daily history accounts for
const RETRIES = 3;

const args = process.argv.slice(2);
const markets = args.filter((a) => /^[A-Z0-9]+-[A-Z0-9]+$/.test(a));
const ivArg = args.indexOf('--intervals');
const intervals = ivArg >= 0 ? args[ivArg + 1].split(',') : Object.keys(TV_INTERVAL);
if (!markets.length) markets.push('BTC-EUR', 'ETH-EUR');
for (const iv of intervals) {
  if (!(iv in TV_INTERVAL)) { console.error(`cannot check ${iv}: TradingView's scanner only has ${Object.keys(TV_INTERVAL).join(', ')}`); process.exit(2); }
}

/** TradingView's symbol for a Bitvavo market: BTC-EUR → BITVAVO:BTCEUR. */
const tvSymbol = (market) => `BITVAVO:${market.replace('-', '')}`;

/** { close, k, d } of the last closed bar per interval, as TradingView's scanner reports them. */
async function fromTradingView(market, ivs) {
  const columns = ivs.flatMap((iv) => [`close[1]${TV_INTERVAL[iv]}`, `Stoch.RSI.K[1]${TV_INTERVAL[iv]}`, `Stoch.RSI.D[1]${TV_INTERVAL[iv]}`]);
  const r = await fetch(SCANNER, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbols: { tickers: [tvSymbol(market)] }, columns }),
  });
  if (!r.ok) throw new Error(`TradingView HTTP ${r.status}`);
  const row = (await r.json()).data?.[0];
  if (!row) throw new Error(`TradingView does not know ${tvSymbol(market)}`);
  const out = {};
  ivs.forEach((iv, i) => { out[iv] = { close: row.d[3 * i], k: row.d[3 * i + 1], d: row.d[3 * i + 2] }; });
  return out;
}

/** Candles from Bitvavo, oldest first, the still-open one last. */
async function fromBitvavo(market, iv) {
  const r = await fetch(`${BITVAVO}/${market}/candles?interval=${iv}&limit=${CANDLES}`);
  if (!r.ok) throw new Error(`Bitvavo HTTP ${r.status}`);
  const rows = await r.json();
  if (rows.error) throw new Error(`Bitvavo: ${rows.error}`);
  return rows.map(([t, o, h, l, c]) => ({ openTime: t, close: Number(c) })).sort((a, b) => a.openTime - b.openTime);
}

/** Our K/D (0–100) of the last closed candle (the one before the still-open last candle). */
function ours(candles) {
  const { k, d } = stochRsiLines(candles.map((c) => c.close));
  return { close: candles.at(-2).close, k: 100 * k.at(-2), d: 100 * d.at(-2) };
}

const fmt = (v) => (Number.isFinite(v) ? v.toFixed(2).padStart(6) : '   NaN');
let failures = 0;
let skipped = 0;

for (const market of markets) {
  console.log(`\n${market} (${tvSymbol(market)})`);
  console.log('  tf   last closed bar     close ours / TV        K ours / TV        D ours / TV      max diff');
  for (const iv of intervals) {
    let line = null;
    for (let attempt = 1; attempt <= RETRIES; attempt++) {
      // Both fetched at once so they see the live bar as close to the same moment as possible.
      const [tv, candles] = await Promise.all([fromTradingView(market, [iv]).then((t) => t[iv]), fromBitvavo(market, iv)]);
      const us = ours(candles);
      const sameBar = us.close === tv.close;
      const diff = Math.max(Math.abs(us.k - tv.k), Math.abs(us.d - tv.d));
      const bar = new Date(candles.at(-2).openTime).toISOString().slice(0, 16).replace('T', ' ');
      line = `  ${iv.padEnd(4)} ${bar}   ${String(us.close).padStart(9)} / ${String(tv.close).padEnd(9)}  ${fmt(us.k)} / ${fmt(tv.k)}   ${fmt(us.d)} / ${fmt(tv.d)}    ${diff.toFixed(3)}`;
      if (!sameBar && attempt < RETRIES) continue;   // the bar may have rolled over in between: try again
      if (!sameBar) { line += '   not the same bar: TradingView\'s close differs from Bitvavo\'s candle, not judged'; skipped++; }
      else if (diff <= EXACT) line += '   exact';
      else if (diff <= TOLERANCE) line += '   ok (TradingView\'s history of this bar size differs slightly)';
      else { line += '   MISMATCH'; failures++; }
      break;
    }
    console.log(line);
  }
}

console.log(failures ? `\n${failures} timeframe(s) differ from TradingView` : `\nall judged timeframes match TradingView${skipped ? ` (${skipped} not judged)` : ''}`);
process.exit(failures ? 1 : 0);
