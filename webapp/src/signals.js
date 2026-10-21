// Buy-signal rules per indicator. Each returns a boolean array aligned with the candles.

import { sma } from './indicators.js';

export const RSI_OVERSOLD = 30;     // default RSI trigger (0–100)
export const STOCH_OVERSOLD = 0.2;  // default Stoch RSI trigger (0–1)
export const TREND_SMA_PERIOD = 200;

export const STOCH2_INTERVAL = '4h';   // default candle size of the second Stoch RSI

/** Tunable trigger levels; the defaults above apply when a key is missing. */
export const DEFAULT_PARAMS = { rsiMax: RSI_OVERSOLD, stochMax: STOCH_OVERSOLD, srsiRule: 'cross', stochMax2: STOCH_OVERSOLD, srsi2Interval: STOCH2_INTERVAL, srsi2Rule: 'under', smaPeriod: TREND_SMA_PERIOD, smaDir: 'under', ichiRule: 'cloud' };

/** RSI: candle closes with RSI at or below the trigger line. */
export function rsiBuy({ rsi }, { rsiMax = RSI_OVERSOLD } = {}) {
  return rsi.map((v) => !Number.isNaN(v) && v <= rsiMax);
}

/**
 * Stochastic RSI, rule per `srsiRule`: 'cross' — %K crosses above %D while still at or below the
 * trigger line (one candle per upturn); 'under' — %K at or below the line (every candle while
 * oversold, like the RSI rule), so it can serve as a filter for the other indicators in "all fire".
 */
export function stochRsiBuy({ k, d }, { stochMax = STOCH_OVERSOLD, srsiRule = 'cross' } = {}) {
  return stochRule(k, d, stochMax, srsiRule);
}

/**
 * Second Stochastic RSI, computed on its own candle size (`params.srsi2Interval`) and carried onto the
 * chart candles (`k2`/`d2`, see stochRsiFrom in indicators.js), rule per `srsi2Rule` as above. Its
 * default is 'under': on a bigger candle size the lines only move when such a candle closes, so a
 * cross would fire on a single chart candle and hardly ever on the same candle as another indicator's
 * cross; 'under' holds for every chart candle while that candle size is oversold.
 */
export function stochRsi2Buy({ rsi, k2, d2 }, { stochMax2 = STOCH_OVERSOLD, srsi2Rule = 'under' } = {}) {
  if (!k2 || !d2) return rsi.map(() => false);   // its candles are not loaded (yet)
  return stochRule(k2, d2, stochMax2, srsi2Rule);
}

function stochRule(k, d, max, rule) {
  if (rule === 'under') return k.map((v) => !Number.isNaN(v) && v <= max);
  return k.map((_, i) => {
    if (i === 0) return false;
    const k0 = k[i - 1], d0 = d[i - 1], k1 = k[i], d1 = d[i];
    if ([k0, d0, k1, d1].some(Number.isNaN)) return false;
    return k0 <= d0 && k1 > d1 && k1 <= max;
  });
}

const STOCH_RULES = (key) => ({
  key,
  options: [
    { value: 'cross', title: 'buy the upturn: %K crosses above %D while at or below the level — one candle per cross' },
    { value: 'under', title: 'buy while oversold: %K at or below the level on this candle — holds for every candle under it, so it combines with "all fire"' },
  ],
});
const ruleMark = (rule) => (rule === 'under' ? '≤' : '⤴');

/**
 * SMA condition, direction per `smaDir`: 'under' — close below its own SMA(period),
 * price at a discount; 'above' — close over it, a trend filter for "all fire" mode.
 * Computed here from the closes (not in computeAll) because the period is tunable per view.
 */
export function smaBuy({ closes }, { smaPeriod = TREND_SMA_PERIOD, smaDir = 'under' } = {}) {
  const ma = sma(closes, smaPeriod);
  return closes.map((c, i) => !Number.isNaN(ma[i]) && (smaDir === 'under' ? c < ma[i] : c > ma[i]));
}

/** Bollinger Bands: candle closes at or below the lower band (20, 2σ). */
export function bollingerBuy({ closes, bbLower }) {
  return closes.map((c, i) => !Number.isNaN(bbLower[i]) && c <= bbLower[i]);
}

/** MACD: bullish crossover — the histogram flips from ≤ 0 to > 0. */
export function macdBuy({ hist }) {
  return hist.map((h, i) => {
    if (i === 0) return false;
    const prev = hist[i - 1];
    if (Number.isNaN(prev) || Number.isNaN(h)) return false;
    return prev <= 0 && h > 0;
  });
}

/**
 * Ichimoku, rule per `ichiRule`: 'cloud' — the close breaks out above the cloud (previous close at or
 * below the cloud top, this one above it); 'tk' — Tenkan-sen crosses above Kijun-sen (a "TK cross").
 * Lines are drawn on the price chart (9/26/52, displaced 26).
 */
export function ichimokuBuy({ closes, tenkan, kijun, senkouA, senkouB }, { ichiRule = 'cloud' } = {}) {
  return closes.map((c, i) => {
    if (i === 0) return false;
    if (ichiRule === 'tk') {
      const t0 = tenkan[i - 1], k0 = kijun[i - 1], t1 = tenkan[i], k1 = kijun[i];
      if ([t0, k0, t1, k1].some(Number.isNaN)) return false;
      return t0 <= k0 && t1 > k1;
    }
    const top0 = Math.max(senkouA[i - 1], senkouB[i - 1]);
    const top1 = Math.max(senkouA[i], senkouB[i]);
    if (Number.isNaN(top0) || Number.isNaN(top1)) return false;
    return closes[i - 1] <= top0 && c > top1;
  });
}

// `param` describes the slider for the indicator's trigger level: which key in the
// params object it sets, its range/step in the params' own unit, and how to show it.
export const INDICATORS = [
  {
    id: 'rsi', label: 'RSI', buy: rsiBuy,
    hint: (p) => `RSI(14) ≤ ${fmtRsi(p.rsiMax)}`,
    param: { key: 'rsiMax', min: 5, max: 95, step: 1, format: fmtRsi, label: 'RSI at or below' },
  },
  {
    id: 'srsi', label: 'S-RSI', buy: stochRsiBuy,
    hint: (p) => (p.srsiRule === 'under'
      ? `Stoch RSI %K ≤ ${fmtStoch(p.stochMax)} (every candle while under it)`
      : `%K crosses above %D, K ≤ ${fmtStoch(p.stochMax)}`),
    level: (p) => `${ruleMark(p.srsiRule)}${fmtStoch(p.stochMax)}`,
    param: { key: 'stochMax', min: 0.05, max: 0.95, step: 0.01, format: fmtStoch, label: 'K at or below' },
    toggle: STOCH_RULES('srsiRule'),
  },
  {
    id: 'srsi2', label: 'S-RSI 2', buy: stochRsi2Buy,
    hint: (p) => `second Stoch RSI on ${p.srsi2Interval} candles: ${p.srsi2Rule === 'under'
      ? `%K ≤ ${fmtStoch(p.stochMax2)} (every chart candle while under it)`
      : `%K crosses above %D, K ≤ ${fmtStoch(p.stochMax2)}`} — pick its candle size in the hover menu: any number of hours, days, weeks or months`,
    level: (p) => `${p.srsi2Interval} ${ruleMark(p.srsi2Rule)}${fmtStoch(p.stochMax2)}`,
    param: { key: 'stochMax2', min: 0.05, max: 0.95, step: 0.01, format: fmtStoch, label: 'K at or below' },
    // A candle size: a count and a unit (`3h`, `5d`, …); the units on offer depend on the coin's store.
    interval: { key: 'srsi2Interval', label: 'candle size' },
    toggle: STOCH_RULES('srsi2Rule'),
  },
  { id: 'macd', label: 'MACD', buy: macdBuy, hint: () => 'MACD line crosses above signal' },
  { id: 'bb', label: 'BB', buy: bollingerBuy, hint: () => 'close at or below the lower Bollinger band (20, 2σ); bands are drawn on the price chart' },
  {
    id: 'ichi', label: 'ICHI', buy: ichimokuBuy,
    hint: (p) => (p.ichiRule === 'tk'
      ? 'Tenkan-sen (9) crosses above Kijun-sen (26) — TK cross; the Ichimoku lines are drawn on the price chart'
      : 'close breaks out above the Ichimoku cloud (Span A/B, 9/26/52 displaced 26); the lines are drawn on the price chart'),
    level: (p) => p.ichiRule,
    toggle: {
      key: 'ichiRule',
      options: [
        { value: 'cloud', title: 'buy the breakout: close crosses above the cloud' },
        { value: 'tk', title: 'buy the TK cross: Tenkan crosses above Kijun' },
      ],
    },
  },
  {
    id: 'sma', label: 'SMA', buy: smaBuy,
    hint: (p) => (p.smaDir === 'above'
      ? `close above SMA(${p.smaPeriod}) — trend filter: combine with "all fire" so dips only trigger in an uptrend`
      : `close under SMA(${p.smaPeriod}) — price below its own average`),
    level: (p) => `${p.smaDir === 'above' ? '>' : '<'}${p.smaPeriod}`,
    param: { key: 'smaPeriod', min: 20, max: 300, step: 10, format: (v) => `${v}`, label: 'SMA period' },
    toggle: {
      key: 'smaDir',
      options: [
        { value: 'under', title: 'buy the discount: close below the average' },
        { value: 'above', title: 'trend filter: only buy while the trend is up' },
      ],
    },
  },
];
function fmtRsi(v) { return `${Math.round(v)}`; }
function fmtStoch(v) { return `${Math.round(v * 100)}%`; }

/**
 * Combines the enabled indicators into one boolean per candle.
 * mode 'all': every enabled indicator must fire on that candle; 'any': at least one.
 * `params` holds the trigger levels (see DEFAULT_PARAMS).
 */
export function combineBuySignals(series, enabledIds, mode, params = DEFAULT_PARAMS) {
  const active = INDICATORS.filter((ind) => enabledIds.includes(ind.id));
  if (active.length === 0) return series.rsi.map(() => false);
  const arrays = active.map((ind) => ind.buy(series, params));
  return arrays[0].map((_, i) =>
    mode === 'any' ? arrays.some((a) => a[i]) : arrays.every((a) => a[i])
  );
}
