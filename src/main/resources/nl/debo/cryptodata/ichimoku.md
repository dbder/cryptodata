# Ichimoku Cloud — Ichimoku Kinko Hyo (9 / 26 / 52, displaced 26)

Implemented in `IchimokuCloud` on top of `Indicators.midpoint`, configured by
an `IchimokuPeriods` record and reported by the pipeline as four prices per
row — **Tenkan**, **Kijun**, **Span A**, **Span B** — plus the cloud position
and a 0..1 **Ichimoku stat**.

## Idea

"One glance equilibrium chart": every line is a *midpoint of the recent
range* rather than an average of closes, so it reacts to the extremes a
trend actually touched. Two spans are drawn 26 candles **ahead** and the
area between them is shaded — the cloud. Price above the cloud is an
uptrend, below it a downtrend, inside it no trend.

```text
            ┌ Tenkan (9)   fast, hugs the price
price  ╱╲  ╱┘
      ╱  ╲╱     ┌ Kijun (26)  slow, the "base line"
     ╱  ┌───────┘
    ╱   │▒▒▒▒▒▒▒▒▒▒▒  cloud = area between Span A and Span B,
   ╱    │▒▒▒▒▒▒▒▒▒▒▒  computed 26 candles ago, so it stands
  ╱     └───────────  under (or over) today's candle
```

## Building blocks

### Midpoint

`Indicators.midpoint(highs, lows, period)`:

```text
midpoint_i = (max(high_(i−period+1..i)) + min(low_(i−period+1..i))) / 2
```

NaN before the first full window, like every other series.

### The five lines

| Line | Formula | Shift |
|---|---|---|
| Tenkan-sen (conversion) | `midpoint(9)` | none |
| Kijun-sen (base) | `midpoint(26)` | none |
| Senkou Span A | `(Tenkan + Kijun) / 2` | 26 forward |
| Senkou Span B | `midpoint(52)` | 26 forward |
| Chikou Span (lagging) | `close` | 26 **back** |

`IchimokuCloud.compute` applies the shifts, so index `i` of every list is
the value that applies to candle `i` on a chart: `senkouA.get(i)` is the
Span A that was computed at `i − 26`, and `chikouReference.get(i)` is the
close of `i − 26` — the price the Chikou Span (today's close drawn 26
candles back) is compared with. The last 26 candles of the *projected*
cloud (the part drawn to the right of today) are not reported: they say
something about the future and nothing about the current row.

Warmup: Span B needs 52 candles and is shifted 26, so the first complete
cloud sits at candle 78 (`IchimokuPeriods.warmup()`). Well inside the 200
candles the pipeline fetches.

## Ichimoku stat (0..1)

`IchimokuCloud.stat(i, close)` turns the cloud into the same 0 = buy,
1 = sell scale the other stats use. Four classic readings each score
**1 bullish / 0 bearish / 0.5 neutral**; the stat is `1 − average`:

| Reading | Bullish | Bearish |
|---|---|---|
| close vs cloud | above the cloud | below the cloud (inside = neutral) |
| Tenkan vs Kijun | Tenkan above | Tenkan below |
| cloud colour | Span A above Span B (green) | Span A below Span B (red) |
| Chikou | close above the close of 26 candles ago | below |

So `0.0` is a textbook uptrend (every reading bullish), `1.0` a textbook
downtrend, and the values in between count how many readings disagree. It
is a **trend** stat: unlike RSI or MADR, a low value does not mean "cheap"
but "trending up". The combined `ResultRow.score()` averages it in with
the others.

```text
0 ────────────── 0.5 ────────────── 1
all four bullish  mixed/no trend   all four bearish
BUY side                            SELL side
```

## In the report

| Column | Content |
|---|---|
| Tenkan, Kijun | the two lines, in price |
| Tenkan/Kijun | `Bullish` / `Bearish` / `Cross` |
| Span A, Span B | the cloud edges that apply to this candle, in price |
| Cloud | `Above cloud` / `In cloud` / `Below cloud` |
| Ichimoku Stat, range | the stat and its 0.2 bucket; ≥ 0.8 red, ≤ 0.2 green |

Select it with `ICHIMOKU` in the `indicators` file. Left out, the row has
NaN for all five values and the columns disappear, like every other
indicator (see [analysis-pipeline.md](analysis-pipeline.md)).
