// The "sheet" of the Java analysis (CryptoAnalysis → XslxPrinter), computed from the candle store:
// one ResultRow per market and interval, with the same columns, ranges and score as the XLSX report.
// Pure functions, used by the dev server (vite.config.js, which serves /api/report) and the table view.
import { rsi, stochasticRsi, sma, ema, macdLine, maDistanceRatio, scaledMacdHistogram, zScoreNormalize, ichimoku, ichimokuStat, ICHIMOKU_PERIODS } from './indicators.js';

/** Candles per row: CryptoAnalysis asks for 200 and the store answers with the newest 199 closed ones. */
export const WINDOW = 199;
/** The intervals the Bitvavo report covers (CryptoAnalysisBitvavo: exchange intervals plus the derived 2d). */
export const REPORT_INTERVALS = ['1d', '2d', '1W', '1M'];
/** Indicator names as the `indicators` resource spells them. */
export const ALL_INDICATORS = ['RSI', 'STOCH-RSI', 'K', 'D', 'MACD', 'MADR', 'ICHIMOKU'];

// Same parameters as CryptoAnalysis.
const RSI_PERIOD = 14, STOCH_RSI_PERIOD = 14, K_PERIOD = 3, D_PERIOD = 3;
const MACD_FAST = 12, MACD_SLOW = 26, MACD_SIGNAL = 9, MADR_SMA = 50, NORMALIZER_WINDOW = 50;

/**
 * Port of IndicatorAnalyzer.latestRow: the newest closed candle on which every selected indicator is
 * complete, or null. `indicators` is a Set of ALL_INDICATORS names; the others come out as NaN, like
 * the Java row, so the score only averages what was selected.
 */
export function latestRow(symbol, interval, candles, indicators, now = Date.now()) {
  const closed = candles.filter((c) => c.closeTime <= now).slice(-WINDOW);
  if (!closed.length) return null;
  const closes = closed.map((c) => c.close);
  const highs = closed.map((c) => c.high);
  const lows = closed.map((c) => c.low);
  const rsiS = rsi(closes, RSI_PERIOD);
  const stoch = stochasticRsi(rsiS, STOCH_RSI_PERIOD);
  const k = sma(stoch, K_PERIOD);
  const d = sma(k, D_PERIOD);
  const macd = macdLine(closes, MACD_FAST, MACD_SLOW);
  const signal = ema(macd, MACD_SIGNAL);
  const madr = zScoreNormalize(maDistanceRatio(closes, MADR_SMA), NORMALIZER_WINDOW);
  const macdStat = zScoreNormalize(scaledMacdHistogram(macd, signal, closes), NORMALIZER_WINDOW);
  const cloud = ichimoku(highs, lows, closes, ICHIMOKU_PERIODS);
  const ichiStat = ichimokuStat(cloud, closes);

  const want = (name) => indicators.has(name);
  const missing = (s, i) => i >= s.length || Number.isNaN(s[i]);
  for (let i = closed.length - 1; i >= 0; i--) {
    if ((want('RSI') && missing(rsiS, i)) || (want('STOCH-RSI') && missing(stoch, i))
      || (want('K') && missing(k, i)) || (want('D') && missing(d, i))
      || (want('MACD') && (missing(macd, i) || missing(signal, i)))
      || (want('ICHIMOKU') && missing(ichiStat, i))) continue;
    // The normalized stats need a long warmup; fall back to neutral instead of dropping the row.
    const madrValue = Number.isNaN(madr[i]) ? 0.5 : madr[i];
    // A positive histogram is bullish, so flip the normalization to keep 0 = buy, 1 = sell.
    const macdStatValue = Number.isNaN(macdStat[i]) ? 0.5 : 1 - macdStat[i];
    return withDerived({
      symbol, interval,
      begin: dutchDate(closed[i].openTime),
      time: new Date(closed[i].closeTime).toISOString(),
      close: closed[i].close,
      rsi: want('RSI') ? rsiS[i] : NaN,
      stochRsi: want('STOCH-RSI') ? stoch[i] : NaN,
      k: want('K') ? k[i] : NaN,
      d: want('D') ? d[i] : NaN,
      macd: want('MACD') ? macd[i] : NaN,
      macdSignal: want('MACD') ? signal[i] : NaN,
      macdHistogram: want('MACD') ? macd[i] - signal[i] : NaN,
      madr: want('MADR') ? madrValue : NaN,
      macdStat: want('MACD') ? macdStatValue : NaN,
      tenkan: want('ICHIMOKU') ? cloud.tenkan[i] : NaN,
      kijun: want('ICHIMOKU') ? cloud.kijun[i] : NaN,
      senkouA: want('ICHIMOKU') ? cloud.senkouA[i] : NaN,
      senkouB: want('ICHIMOKU') ? cloud.senkouB[i] : NaN,
      ichimokuStat: want('ICHIMOKU') ? ichiStat[i] : NaN,
    });
  }
  return null;
}

/** Adds the computed columns of ResultRow: quote currency, the range buckets and the score. */
function withDerived(r) {
  const stats = [r.rsi / 100, r.stochRsi, r.k, r.d, r.madr, r.macdStat, r.ichimokuStat].filter((v) => !Number.isNaN(v));
  const score = stats.length ? stats.reduce((a, b) => a + b, 0) / stats.length : 0.5;
  return {
    ...r,
    quoteCurrency: quoteCurrency(r.symbol),
    rsiRange: rsiRange(r.rsi),
    stochRsiRange: unitRange(r.stochRsi), kRange: unitRange(r.k), dRange: unitRange(r.d),
    macdRange: signRange(r.macd), macdSignalRange: signRange(r.macdSignal), macdHistogramRange: signRange(r.macdHistogram),
    madrRange: unitRange(r.madr), macdStatRange: unitRange(r.macdStat),
    tenkanKijunRange: tenkanKijunRange(r.tenkan, r.kijun), cloudRange: cloudRange(r.close, r.senkouA, r.senkouB),
    ichimokuStatRange: unitRange(r.ichimokuStat),
    score, scoreRange: unitRange(score),
  };
}

/** "EUR" for EUR pairs, "USD" for dollar and dollar-stablecoin pairs, otherwise the raw quote asset. */
function quoteCurrency(symbol) {
  const quote = symbol.slice(symbol.indexOf('-') + 1);
  return ['USDT', 'USDC', 'BUSD', 'USD'].includes(quote) ? 'USD' : quote;
}
const clampIndex = (scaled, buckets) => Math.max(0, Math.min(buckets - 1, Math.floor(scaled)));
/** RSI in steps of 10, e.g. "60-70". NaN → "". */
function rsiRange(v) {
  if (Number.isNaN(v)) return '';
  const idx = clampIndex(v / 10, 10);
  return `${String(idx * 10).padStart(2, '0')}-${(idx + 1) * 10}`;
}
/** A 0..1 value in steps of 0.2, e.g. "0.2-0.4". NaN → "". */
function unitRange(v) {
  if (Number.isNaN(v)) return '';
  const idx = clampIndex(v * 5, 5);
  return `${(idx * 0.2).toFixed(1)}-${((idx + 1) * 0.2).toFixed(1)}`;
}
function signRange(v) {
  if (Number.isNaN(v)) return '';
  return v > 0 ? 'Positive' : v < 0 ? 'Negative' : 'Zero';
}
/** Tenkan-sen relative to Kijun-sen (ResultRow.tenkanKijunRange). NaN → "". */
function tenkanKijunRange(tenkan, kijun) {
  if (Number.isNaN(tenkan) || Number.isNaN(kijun)) return '';
  return tenkan > kijun ? 'Bullish' : tenkan < kijun ? 'Bearish' : 'Cross';
}
/** Where the close sits relative to the cloud (ResultRow.cloudRange). NaN → "". */
function cloudRange(close, senkouA, senkouB) {
  if (Number.isNaN(senkouA) || Number.isNaN(senkouB)) return '';
  if (close > Math.max(senkouA, senkouB)) return 'Above cloud';
  if (close < Math.min(senkouA, senkouB)) return 'Below cloud';
  return 'In cloud';
}

// Port of DutchDate.compact: "za 9 aug '26" in UTC (CLDR nl abbreviations as JDK 25 renders them).
const DAYS = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
export function dutchDate(ms) {
  const d = new Date(ms);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} '${String(d.getUTCFullYear() % 100).padStart(2, '0')}`;
}

/**
 * The columns of the XLSX, in order (XslxPrinter.COLUMNS): header, the row field, how to show it
 * (text / center / 2 or 4 decimals), the indicator it belongs to (null = always shown) and the
 * red/green rule: `band` = [sell from, buy to] (≥ first is red, ≤ second is green), `zero` = above
 * zero green, below red.
 */
export const COLUMNS = [
  { header: 'Symbol', key: 'symbol', kind: 'text' },
  { header: 'Name', key: 'name', kind: 'text' },
  { header: 'EUR/USD', key: 'quoteCurrency', kind: 'center' },
  { header: 'Interval', key: 'interval', kind: 'center' },
  { header: 'Begin', key: 'begin', kind: 'center' },
  { header: 'Time', key: 'time', kind: 'text' },
  { header: 'Close', key: 'close', kind: 'dec2' },
  { header: 'RSI', key: 'rsi', kind: 'dec4', gate: 'RSI', band: [70, 30] },
  { header: 'RSI Range', key: 'rsiRange', kind: 'center', gate: 'RSI' },
  { header: 'StochRSI', key: 'stochRsi', kind: 'dec4', gate: 'STOCH-RSI', band: [0.8, 0.2] },
  { header: 'StochRSI Range', key: 'stochRsiRange', kind: 'center', gate: 'STOCH-RSI' },
  { header: 'K', key: 'k', kind: 'dec4', gate: 'K' },
  { header: 'K Range', key: 'kRange', kind: 'center', gate: 'K' },
  { header: 'D', key: 'd', kind: 'dec4', gate: 'D' },
  { header: 'D Range', key: 'dRange', kind: 'center', gate: 'D' },
  { header: 'MACD', key: 'macd', kind: 'dec4', gate: 'MACD' },
  { header: 'MACD Range', key: 'macdRange', kind: 'center', gate: 'MACD' },
  { header: 'Signal', key: 'macdSignal', kind: 'dec4', gate: 'MACD' },
  { header: 'Signal Range', key: 'macdSignalRange', kind: 'center', gate: 'MACD' },
  { header: 'Histogram', key: 'macdHistogram', kind: 'dec4', gate: 'MACD', zero: true },
  { header: 'Hist Range', key: 'macdHistogramRange', kind: 'center', gate: 'MACD' },
  { header: 'MADR', key: 'madr', kind: 'dec4', gate: 'MADR', band: [0.8, 0.2] },
  { header: 'MADR Range', key: 'madrRange', kind: 'center', gate: 'MADR' },
  { header: 'MACD Stat', key: 'macdStat', kind: 'dec4', gate: 'MACD', band: [0.8, 0.2] },
  { header: 'MACD Stat Range', key: 'macdStatRange', kind: 'center', gate: 'MACD' },
  { header: 'Tenkan', key: 'tenkan', kind: 'dec4', gate: 'ICHIMOKU' },
  { header: 'Kijun', key: 'kijun', kind: 'dec4', gate: 'ICHIMOKU' },
  { header: 'Tenkan/Kijun', key: 'tenkanKijunRange', kind: 'center', gate: 'ICHIMOKU' },
  { header: 'Span A', key: 'senkouA', kind: 'dec4', gate: 'ICHIMOKU' },
  { header: 'Span B', key: 'senkouB', kind: 'dec4', gate: 'ICHIMOKU' },
  { header: 'Cloud', key: 'cloudRange', kind: 'center', gate: 'ICHIMOKU' },
  { header: 'Ichimoku Stat', key: 'ichimokuStat', kind: 'dec4', gate: 'ICHIMOKU', band: [0.8, 0.2] },
  { header: 'Ichimoku Stat Range', key: 'ichimokuStatRange', kind: 'center', gate: 'ICHIMOKU' },
  { header: 'Score', key: 'score', kind: 'dec4', band: [0.7, 0.3] },
  { header: 'Score Range', key: 'scoreRange', kind: 'center' },
];

/** The columns shown for a run on `indicators` (a Set of names). */
export const columnsFor = (indicators) => COLUMNS.filter((c) => !c.gate || indicators.has(c.gate));
export const isNumeric = (col) => col.kind === 'dec2' || col.kind === 'dec4';

/** Cell text as the XLSX shows it. */
export function formatCell(col, value) {
  if (col.kind === 'dec2') return Number.isNaN(value) ? '' : fixed(value, 2);
  if (col.kind === 'dec4') return Number.isNaN(value) ? '' : fixed(value, 4);
  return value ?? '';
}

/**
 * Like Java's String.format("%.nf"): rounds the shortest decimal form of the number half-up, so
 * 19.055 becomes "19.06" (toFixed would give "19.05" from the binary value) and a tiny negative
 * keeps its sign ("-0.0000"), exactly as the CSV and XLSX show it.
 */
export function fixed(value, decimals) {
  if (!Number.isFinite(value)) return String(value);
  const sign = value < 0 ? '-' : '';
  const [mant, exp = '0'] = Math.abs(value).toExponential().split('e');
  const digits = mant.replace('.', '');
  const pointAt = 1 + Number(exp);                       // digits before the decimal point
  const want = pointAt + decimals;                       // digits to keep
  let kept = want <= 0 ? '' : digits.slice(0, want).padEnd(want, '0');
  const next = want < 0 ? 0 : Number(digits[want] ?? '0');
  if (next >= 5) kept = String(BigInt(kept || '0') + 1n).padStart(kept.length, '0');
  const all = kept.padStart(decimals + 1, '0');
  const intPart = all.slice(0, all.length - decimals) || '0';
  return `${sign}${intPart}${decimals ? '.' + all.slice(all.length - decimals) : ''}`;
}

/** 'red', 'green' or '' for a numeric cell, per the column's rule. */
export function highlight(col, value) {
  if (Number.isNaN(value) || value == null) return '';
  if (col.band) return value >= col.band[0] ? 'red' : value <= col.band[1] ? 'green' : '';
  if (col.zero) return value > 0 ? 'green' : value < 0 ? 'red' : '';
  return '';
}

/**
 * Parses the `indicators` resource (one name per line, `#` comments) into a Set; an empty or
 * invalid selection falls back to all seven so the table never comes up blank.
 */
export function parseIndicators(text) {
  const names = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const valid = names.filter((n) => ALL_INDICATORS.includes(n.toUpperCase())).map((n) => n.toUpperCase());
  return new Set(valid.length ? valid : ALL_INDICATORS);
}
