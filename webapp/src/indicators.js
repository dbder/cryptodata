// Straight ports of nl.debo.cryptodata.tools.Indicators (Java). Every function
// returns an array of the same length as its input, NaN-padded during warmup.

const nanArray = (n) => new Array(n).fill(NaN);

/** RSI, Wilder smoothing (see rsi.md). First value at index `period`. */
export function rsi(prices, period = 14) {
  const result = nanArray(prices.length);
  if (prices.length <= period) return result;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const change = prices[i] - prices[i - 1];
    if (change > 0) gainSum += change;
    else lossSum -= change;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  result[period] = toRsi(avgGain, avgLoss);

  for (let i = period + 1; i < prices.length; i++) {
    const change = prices[i] - prices[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(change, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-change, 0)) / period;
    result[i] = toRsi(avgGain, avgLoss);
  }
  return result;
}

function toRsi(avgGain, avgLoss) {
  if (avgLoss === 0) return 100;
  if (avgGain === 0) return 0;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

/** Position of RSI inside its own min-max window, 0..1 (see stochastic-rsi.md). */
export function stochasticRsi(rsiSeries, period = 14) {
  const result = nanArray(rsiSeries.length);
  for (let i = period - 1; i < rsiSeries.length; i++) {
    const current = rsiSeries[i];
    if (Number.isNaN(current)) continue;
    let lowest = Infinity;
    let highest = -Infinity;
    let valid = true;
    for (let j = i - period + 1; j <= i; j++) {
      const v = rsiSeries[j];
      if (Number.isNaN(v)) { valid = false; break; }
      lowest = Math.min(lowest, v);
      highest = Math.max(highest, v);
    }
    if (!valid) continue;
    const range = highest - lowest;
    result[i] = range === 0 ? 0 : (current - lowest) / range;
  }
  return result;
}

/** NaN-aware simple moving average: only set when the whole window is valid. */
export function sma(values, period) {
  const result = nanArray(values.length);
  for (let i = period - 1; i < values.length; i++) {
    let sum = 0;
    let valid = true;
    for (let j = i - period + 1; j <= i; j++) {
      const v = values[j];
      if (Number.isNaN(v)) { valid = false; break; }
      sum += v;
    }
    if (valid) result[i] = sum / period;
  }
  return result;
}

/** EMA seeded on the first run of `period` consecutive valid values; NaN inputs are skipped. */
export function ema(values, period) {
  const result = nanArray(values.length);
  let start = -1;
  let run = 0;
  for (let i = 0; i < values.length; i++) {
    if (Number.isNaN(values[i])) run = 0;
    else if (++run === period) { start = i; break; }
  }
  if (start < 0) return result;

  let sum = 0;
  for (let j = start - period + 1; j <= start; j++) sum += values[j];
  let e = sum / period;
  result[start] = e;

  const k = 2 / (period + 1);
  for (let i = start + 1; i < values.length; i++) {
    const v = values[i];
    if (Number.isNaN(v)) continue;
    e = (v - e) * k + e;
    result[i] = e;
  }
  return result;
}

/** Average True Range, Wilder smoothing (port of the Java atr). First value at index `period`. */
export function atr(highs, lows, closes, period = 14) {
  const result = nanArray(closes.length);
  if (closes.length <= period) return result;
  const tr = (i) => Math.max(
    highs[i] - lows[i],
    Math.abs(highs[i] - closes[i - 1]),
    Math.abs(lows[i] - closes[i - 1]),
  );
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr(i);
  let a = sum / period;
  result[period] = a;
  for (let i = period + 1; i < closes.length; i++) {
    a = (a * (period - 1) + tr(i)) / period;
    result[i] = a;
  }
  return result;
}

/** Bollinger Bands: SMA(period) ± mult population standard deviations. */
export function bollingerBands(prices, period = 20, mult = 2) {
  const middle = sma(prices, period);
  const upper = nanArray(prices.length);
  const lower = nanArray(prices.length);
  for (let i = 0; i < prices.length; i++) {
    if (Number.isNaN(middle[i])) continue;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) sq += (prices[j] - middle[i]) ** 2;
    const sd = Math.sqrt(sq / period);
    upper[i] = middle[i] + mult * sd;
    lower[i] = middle[i] - mult * sd;
  }
  return { middle, upper, lower };
}

/** MACD line = EMA(fast) − EMA(slow); NaN unless both are valid. */
export function macdLine(prices, fast = 12, slow = 26) {
  const f = ema(prices, fast);
  const s = ema(prices, slow);
  return prices.map((_, i) =>
    Number.isNaN(f[i]) || Number.isNaN(s[i]) ? NaN : f[i] - s[i]
  );
}

/** Midpoint of the highest high and lowest low over the window (port of Indicators.midpoint): the Ichimoku building block. */
export function midpoint(highs, lows, period) {
  const result = nanArray(highs.length);
  for (let i = period - 1; i < highs.length; i++) {
    let highest = -Infinity;
    let lowest = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      highest = Math.max(highest, highs[j]);
      lowest = Math.min(lowest, lows[j]);
    }
    result[i] = (highest + lowest) / 2;
  }
  return result;
}

/** Hosoda's classic Ichimoku parameters (IchimokuPeriods.standard in Java). */
export const ICHIMOKU_PERIODS = { tenkan: 9, kijun: 26, senkouB: 52, displacement: 26 };

/** Series moved `shift` places to the right, NaN-padded at the start. */
function shiftForward(values, shift) {
  const result = nanArray(values.length);
  for (let i = shift; i < values.length; i++) result[i] = values[i - shift];
  return result;
}

/**
 * Ichimoku Cloud (port of IchimokuCloud.compute), every line aligned to the candle it applies to:
 * tenkan = midpoint(9), kijun = midpoint(26); senkouA = (tenkan + kijun) / 2 and senkouB = midpoint(52),
 * both as computed `displacement` candles ago (the cloud that stands under/over candle i);
 * chikouRef = the close `displacement` candles ago (what the Chikou Span is compared with).
 */
export function ichimoku(highs, lows, closes, p = ICHIMOKU_PERIODS) {
  const tenkan = midpoint(highs, lows, p.tenkan);
  const kijun = midpoint(highs, lows, p.kijun);
  const senkouANow = tenkan.map((t, i) => (Number.isNaN(t) || Number.isNaN(kijun[i]) ? NaN : (t + kijun[i]) / 2));
  return {
    tenkan,
    kijun,
    senkouA: shiftForward(senkouANow, p.displacement),
    senkouB: shiftForward(midpoint(highs, lows, p.senkouB), p.displacement),
    chikouRef: shiftForward(closes, p.displacement),
  };
}

/** 1 when `value` is above `other`, 0 below, 0.5 when equal. */
const above = (value, other) => (value > other ? 1 : value < other ? 0 : 0.5);

/**
 * Ichimoku trend stat per candle (port of IchimokuCloud.stat), 0 = buy .. 1 = sell: four readings score
 * 1 bullish / 0 bearish / 0.5 neutral — close vs cloud (inside = neutral), Tenkan vs Kijun, Span A vs
 * Span B, close vs the close `displacement` candles ago (Chikou, skipped while unavailable) — and the
 * stat is 1 − their average. NaN while the cloud is incomplete.
 */
export function ichimokuStat(cloud, closes) {
  const { tenkan, kijun, senkouA, senkouB, chikouRef } = cloud;
  return closes.map((close, i) => {
    if ([tenkan[i], kijun[i], senkouA[i], senkouB[i]].some(Number.isNaN)) return NaN;
    const top = Math.max(senkouA[i], senkouB[i]);
    const bottom = Math.min(senkouA[i], senkouB[i]);
    let sum = (close > top ? 1 : close < bottom ? 0 : 0.5) + above(tenkan[i], kijun[i]) + above(senkouA[i], senkouB[i]);
    let count = 3;
    if (!Number.isNaN(chikouRef[i])) { sum += above(close, chikouRef[i]); count++; }
    return 1 - sum / count;
  });
}

/** Stochastic RSI (14,3,3) of a close series: the raw stochastic plus its %K and %D lines. */
export function stochRsiLines(closes) {
  const rsiS = rsi(closes, 14);
  const stoch = stochasticRsi(rsiS, 14);
  const k = sma(stoch, 3);
  const d = sma(k, 3);
  return { rsi: rsiS, stoch, k, d };
}

/**
 * A series computed on `other` candles (another candle size of the same market), carried onto
 * `candles`: candle i gets the value of the last `other` candle that closed at or before candle i
 * closes, so nothing from a still-open bigger candle leaks in (no look-ahead); NaN before the first.
 * A bigger candle size gives a step line (the value holds until the next one closes); a smaller one
 * samples the value at each candle's close. The value is only carried as long as the next `other`
 * candle could still be open: past that (a gap, or a store that ends earlier) it is NaN rather than
 * stale. With `other === candles` it is the series itself.
 */
export function alignToCandles(candles, other, values) {
  const result = nanArray(candles.length);
  let j = -1;
  for (let i = 0; i < candles.length; i++) {
    while (j + 1 < other.length && other[j + 1].closeTime <= candles[i].closeTime) j++;
    if (j >= 0 && candles[i].closeTime < nextCloseAfter(other[j])) result[i] = values[j];
  }
  return result;
}

/** When the candle after `c` (same size) closes, assuming no gap. */
const nextCloseAfter = (c) => c.closeTime + (c.closeTime - c.openTime + 1);

/** %K / %D of the Stochastic RSI computed on `other` candles, aligned to `candles` (see alignToCandles). */
export function stochRsiFrom(candles, other) {
  const { k, d } = stochRsiLines(other.map((c) => c.close));
  return { k2: alignToCandles(candles, other, k), d2: alignToCandles(candles, other, d) };
}

/** Everything the chart needs, computed once per candle series. Same parameters as CryptoAnalysis. */
export function computeAll(candles) {
  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const { rsi: rsiS, stoch, k, d } = stochRsiLines(closes);
  const macd = macdLine(closes, 12, 26);
  const signal = ema(macd, 9);
  const hist = macd.map((m, i) =>
    Number.isNaN(m) || Number.isNaN(signal[i]) ? NaN : m - signal[i]
  );
  const bb = bollingerBands(closes, 20, 2);
  const cloud = ichimoku(highs, lows, closes);
  return {
    closes, rsi: rsiS, stochRsi: stoch, k, d, macd, signal, hist, bbUpper: bb.upper, bbMiddle: bb.middle, bbLower: bb.lower,
    tenkan: cloud.tenkan, kijun: cloud.kijun, senkouA: cloud.senkouA, senkouB: cloud.senkouB,
  };
}

/** (close − SMA(period)) / SMA(period): how far price sits from its average (port of maDistanceRatio). */
export function maDistanceRatio(prices, smaPeriod = 50) {
  const avg = sma(prices, smaPeriod);
  return prices.map((p, i) => (Number.isNaN(avg[i]) || avg[i] === 0 ? NaN : (p - avg[i]) / avg[i]));
}

/** MACD histogram divided by price: dimensionless momentum, comparable across coins (port of scaledMacdHistogram). */
export function scaledMacdHistogram(macd, signal, prices) {
  return prices.map((p, i) =>
    Number.isNaN(macd[i]) || Number.isNaN(signal[i]) || p === 0 ? NaN : (macd[i] - signal[i]) / p
  );
}

/**
 * Port of ZScoreNormalizer: each value divided by the standard deviation of its trailing window,
 * squashed with a logistic curve to 0..1 (0.5 at zero, ~0.73 at +1σ). A flat window gives 0.5;
 * a window with a NaN in it gives NaN.
 */
export function zScoreNormalize(values, window = 50) {
  const result = nanArray(values.length);
  for (let i = window - 1; i < values.length; i++) {
    const current = values[i];
    if (Number.isNaN(current)) continue;
    let sum = 0;
    let valid = true;
    for (let j = i - window + 1; j <= i; j++) {
      if (Number.isNaN(values[j])) { valid = false; break; }
      sum += values[j];
    }
    if (!valid) continue;
    const mean = sum / window;
    let sq = 0;
    for (let j = i - window + 1; j <= i; j++) sq += (values[j] - mean) ** 2;
    const std = Math.sqrt(sq / window);
    result[i] = std === 0 ? 0.5 : 1 / (1 + Math.exp(-(current / std)));
  }
  return result;
}
