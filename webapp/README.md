# Crypto Charts (React)

Local candlestick viewer on top of the candle store in `../output/klines-bitvavo/`
(filled by `KlineHistoryImportBitvavo` / `CryptoAnalysisBitvavo`).

```
cd webapp
npm install      # first time only
npm run dev      # opens http://localhost:5173
```

- **Coin / timeframe** — every `<market>_<interval>.csv` in the store (1h … 1M), shown as
  `0G-EUR · Zero Gravity`: the coin names come from Bitvavo's public asset list (fetched by the dev
  server at most once an hour and kept in `../output/bitvavo-asset-names.json` for offline use), the
  filter box matches ticker or name. Plus `2d`: pairs of
  daily candles merged on the fly by the dev server (same rules as the Java `DerivedInterval`, so it
  matches the "2d" rows of the report), listed between 1d and 1W.
  Coins you actually traded (ledger `../output/balance-bitvavo/trades.csv`, written by
  `PrivateInfoImportBitvavo`) are listed first, most recent transaction on top, marked ★.
- **★ my N trades** — your real buys (blue arrow below the bar) and sells (purple arrow above)
  from that ledger on the chart, with the euro amount; several fills in one candle are summed
  ("3 buys €2,990"). The checkbox next to the coin hides them (`mine=0` in the URL).
  The store only holds closed candles, so a trade newer than the store (today's, or since the
  last import) gets a **grey pending candle** in its own time slot, built from the trade
  prices; it disappears once the real candle is imported.
- **RSI / S-RSI / S-RSI 2 / MACD / BB / ICHI / SMA** buttons — each independently toggles an indicator
  (a pane under the candles, or lines on the price chart for BB, ICHI and SMA) and its buy rule.
  Candles at a buy signal turn **gold**. Hovering ICHI switches its rule between `cloud` (close
  breaks out above the Ichimoku cloud) and `tk` (Tenkan crosses above Kijun); the chart shows
  Tenkan (blue), Kijun (orange) and the cloud edges Span A (green) / Span B (red), already shifted
  to the candle they apply to.
- **S-RSI 2** is a second Stochastic RSI with its own **candle size**: hover the button and type a
  count and pick a unit — any number of hours, days, weeks or months, e.g. `3h`, `5d`, `2W` (default
  `4h`; `srsi2iv=` in the URL) — plus its own trigger level (`srsi2=`). A size the store does not
  hold is merged by the dev server from the unit's base candles (`1h`, `1d`, `1W`, `1M`) the way
  `2d` is, counted back from the newest closed base candle. The units on offer are those whose base
  file the coin has.
  Its %K/%D are computed on those candles and carried onto the chart's: each chart candle shows the
  value of the last candle of that size that had **closed** by the chart candle's close, so a bigger
  size gives a step line and nothing from a still-open bigger candle leaks in; a smaller size is
  sampled at each chart candle's close. The value is only carried until the next candle of that
  size should have closed; past a gap in the store (or where that size's store ends earlier than the
  chart's — the status line says so) the line stops. Both S-RSI buttons have a rule switch in the
  hover menu (`srsirule=` / `srsi2rule=` in the URL): `cross` fires on the one candle where %K
  crosses above %D at or below the level, `under` on every candle with %K at or below it. S-RSI 2
  defaults to `under`: on a bigger size a cross lands on a single chart candle and hardly ever on
  the same candle as another indicator's cross, while `under` holds for every chart candle that
  size is oversold, so "all fire" with S-RSI (cross) + S-RSI 2 (under) buys the upturn on the
  chart's candles while the bigger size is still oversold. The dev server is asked
  for the extra candles only while the button is on; **Σ all coins** loads them per coin too, and a
  coin without that size counts as failed.
- **Golden when** — `all fire` (every enabled indicator fires on the same
  candle) or `any fires`.
- **Trade simulation** — every buy signal opens a trade at that candle's close
  (with **skip signal if trade is active** checked — the default — only when no
  trade is open; skipped signals get a gold outline. Unchecked, every signal
  opens its own trade with its own stop/target). Every later candle is judged at its close:
  closes at or below −8% (stop) or at or above +25% (target) sell **at that
  close**, so a candle that closes −10% books −10%. A 0.25% fee is charged on
  the buy and again on the sell. Thresholds, amount per trade (default €1000)
  and fee are editable. Buy/sell arrows on the chart show each trade's € result
  (fees included), entry/stop/target lines mark the open trade, the footer sums
  realized P/L (plus the compounded % for reference) and *show log* lists every
  trade.
- **Σ all coins** — runs the current configuration on every coin that has candles for the
  timeframe. The coins are grouped (Stablecoins, Alpha, L1 / L2 & infra, DeFi, AI / DePIN,
  Gaming / NFT, Meme, Dead, Other — `src/categories.js`, by base asset so BTC-EUR and BTC-USDC
  share a group); a table at the top shows the totals per group and clicking a group (or its
  checkbox) excludes/includes it; the header has a select-all checkbox and `all` / `none` buttons. The coin list and
  its totals only cover the included groups. The select in a coin's row moves it to another
  group; moves and excluded groups are remembered in the browser (localStorage), `reset`
  undoes the moves.
- The selection lives in the URL (`?market=BTC-EUR&interval=1d&ind=rsi,macd&mode=any&stop=8&target=25&stake=1000&fee=0.25&skip=1`),
  so a view can be bookmarked or reloaded (`ichi=cloud|tk` picks the Ichimoku rule, `srsi2iv=3h`
  the candle size of S-RSI 2).

## Buy rules (`src/signals.js`)

| Button | Fires when |
|---|---|
| RSI | RSI(14) ≤ 30 |
| S-RSI | `cross` (default): %K crosses above %D with %K ≤ 0.2 (StochRSI 14/3/3); `under`: %K ≤ 0.2 on this candle |
| S-RSI 2 | same two rules on the candle size picked for it (StochRSI 14/3/3 on e.g. 3h or 5d candles, aligned to the chart's); default `under`, so it works as an "oversold on the bigger size" filter in "all fire" |
| MACD | MACD line crosses above the signal line (histogram ≤ 0 → > 0), 12/26/9 |
| BB | close at or below the lower Bollinger band (20, 2σ) |
| ICHI | `cloud`: previous close at or below the cloud top, this close above it; `tk`: Tenkan-sen (9) crosses above Kijun-sen (26). Cloud = Span A/B (9/26/52) displaced 26 |
| SMA | `under`: close below SMA(period); `above`: close over it (trend filter) |

Simulation rules live in `src/trades.js`; € result of a trade =
`stake × (1 − fee) × exit/entry × (1 − fee) − stake`.

`src/indicators.js` is a 1:1 port of the Java `Indicators` class (same NaN
warmup conventions); on the same 199-candle window it reproduces the values in
the `data-bitvavo-local*.csv` reports exactly.

### Check against TradingView

```
npm run check:tv                                   # BTC-EUR and ETH-EUR, 1h 2h 4h 1d 1W 1M
node scripts/check-tradingview.mjs SOL-EUR --intervals 1h,4h,1d
```

`scripts/check-tradingview.mjs` compares our Stoch RSI (14/3/3) per timeframe with TradingView's
for the same Bitvavo market (`BITVAVO:BTCEUR`): it asks TradingView's public scanner for %K, %D
and the close of the last *closed* bar, fetches that market's candles from Bitvavo's public API,
runs `stochRsiLines` on them and compares the same bar (needs internet; the local store plays no
part). Verdict per timeframe: `exact` (≤ 0.01 on the 0–100 scale), `ok` (≤ 0.5) or `MISMATCH`
(exit code 1). Expect `exact` on 1h/2h/4h and `ok` on 1d/1W: TradingView's daily history of a
Bitvavo market differs slightly from Bitvavo's own daily candles, which the stochastic window
amplifies to a few tenths. Monthly bars are often not even the same bar on both sides
(TradingView's month close is not Bitvavo's); those are shown but not judged. The webapp's own
multiples (3h, 5d, …) cannot be checked this way: the scanner has no such timeframes, and on a
chart TradingView starts those bars at clock boundaries while ours are counted back from the
newest closed base candle.

## Table view

The `chart` / `table` switch at the top right swaps the chart for the web report: one row per coin,
computed live from daily candles in the store by the dev server (`/api/report`, same 199-candle
window and `indicators` selection, see `src/report.js`). It uses the same indicator calculations,
number formats and red/green cells as the XLSX, but unlike the Java report it has no `Interval`
column and does not repeat each coin for 1d, 2d, 1W and 1M. Unsized indicator columns use daily
candles; each sized `STOCH-RSI` column uses its own candle size. The table is sorted on Score
ascending by default (buys on top). Every header has an Excel-like filter menu (⏷): sort, a
searchable checklist of the column's values and, for numbers, a min/max range. Click a coin to open
it on 1d in the chart view.
`?view=table` in the URL opens the table directly.

The table's indicator columns follow the active lines in the configured `indicators` file/resource, in file order.
Repeat `STOCH-RSI` with a size to add independent raw-value columns, for example `STOCH-RSI 5mins`,
`STOCH-RSI 2days` and `STOCH-RSI 1month`; English and Dutch unit words and short forms are accepted.
Each sized value uses its newest closed candle, contributes to Score when available, and shows its
candle close time and source on hover. The server uses a matching candle-store file, merges finer
stored candles when possible, and otherwise fetches a supported interval from Bitvavo's public API.
These sized entries affect the web table only; the Java report continues to use the unsized
indicators.

The dev server exposes the CSVs as JSON via `/api/markets`,
`/api/klines?market=…&interval=…`, `/api/report` and `/api/trades` (see `vite.config.js`); no other
backend is needed. `/api/klines` serves any `N<unit>` interval: a store file when there is one, else
the unit's base candles merged `N` at a time (`3h` from `1h`, `5d` from `1d`, `2W` from `1W`). Refresh candles with `KlineHistoryImportBitvavo` and reload the page.
