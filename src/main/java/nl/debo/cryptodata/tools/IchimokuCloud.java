package nl.debo.cryptodata.tools;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Ichimoku Kinko Hyo over a candle series, with every line aligned to the
 * candle it applies to (the chart shifts are already applied):
 *
 * <ul>
 *   <li>{@code tenkan}: midpoint of the last {@code tenkan} highs/lows.</li>
 *   <li>{@code kijun}: midpoint of the last {@code kijun} highs/lows.</li>
 *   <li>{@code senkouA}: {@code (tenkan + kijun) / 2} computed {@code displacement}
 *       candles ago — the cloud edge that stands above/below candle {@code i}.</li>
 *   <li>{@code senkouB}: midpoint of the last {@code senkouB} highs/lows,
 *       likewise computed {@code displacement} candles ago.</li>
 *   <li>{@code chikouReference}: the close {@code displacement} candles ago,
 *       i.e. the price the Chikou Span (today's close drawn back in time) is
 *       compared with.</li>
 * </ul>
 *
 * All lists follow the {@link Indicators} conventions: same size as the
 * input, NaN until the window (plus displacement) is full.
 */
public record IchimokuCloud(
        List<Double> tenkan,
        List<Double> kijun,
        List<Double> senkouA,
        List<Double> senkouB,
        List<Double> chikouReference
) {

    public static IchimokuCloud compute(List<Double> highs, List<Double> lows, List<Double> closes,
                                        IchimokuPeriods periods) {
        int n = closes.size();
        var tenkan = Indicators.midpoint(highs, lows, periods.tenkan());
        var kijun = Indicators.midpoint(highs, lows, periods.kijun());

        var senkouANow = new ArrayList<Double>(Collections.nCopies(n, Double.NaN));
        for (int i = 0; i < n; i++) {
            double t = tenkan.get(i);
            double k = kijun.get(i);
            if (!Double.isNaN(t) && !Double.isNaN(k)) {
                senkouANow.set(i, (t + k) / 2);
            }
        }
        var senkouBNow = Indicators.midpoint(highs, lows, periods.senkouB());

        int shift = periods.displacement();
        return new IchimokuCloud(
                tenkan,
                kijun,
                shiftForward(senkouANow, shift),
                shiftForward(senkouBNow, shift),
                shiftForward(closes, shift)
        );
    }

    /** Upper edge of the cloud at {@code i}, NaN while either span is NaN. */
    public double cloudTop(int i) {
        return Math.max(senkouA.get(i), senkouB.get(i));
    }

    /** Lower edge of the cloud at {@code i}, NaN while either span is NaN. */
    public double cloudBottom(int i) {
        return Math.min(senkouA.get(i), senkouB.get(i));
    }

    /** True when all four lines have a value at {@code i}. */
    public boolean complete(int i) {
        return i < tenkan.size()
                && !Double.isNaN(tenkan.get(i)) && !Double.isNaN(kijun.get(i))
                && !Double.isNaN(senkouA.get(i)) && !Double.isNaN(senkouB.get(i));
    }

    /**
     * Trend score of the cloud at {@code i}, in the pipeline's 0..1
     * orientation (0 = buy, 1 = sell). Four readings each count 1 when
     * bullish, 0 when bearish and 0.5 when neutral; the stat is one minus
     * their average, so an all-bullish cloud scores 0 and an all-bearish
     * one 1:
     *
     * <ol>
     *   <li>close above the cloud (bullish), below it (bearish), inside (neutral)</li>
     *   <li>Tenkan above Kijun (bullish) or below (bearish)</li>
     *   <li>Senkou A above Senkou B — a green cloud (bullish) or red (bearish)</li>
     *   <li>close above the close {@code displacement} candles ago — Chikou
     *       Span above price (bullish) or below (bearish)</li>
     * </ol>
     *
     * NaN when the cloud is not complete at {@code i}; the Chikou reading is
     * skipped (not counted) when its reference close is still NaN.
     */
    public double stat(int i, double close) {
        if (!complete(i)) {
            return Double.NaN;
        }
        double sum = 0;
        int count = 0;

        sum += above(close, cloudTop(i), cloudBottom(i));
        count++;

        sum += above(tenkan.get(i), kijun.get(i));
        count++;

        sum += above(senkouA.get(i), senkouB.get(i));
        count++;

        double reference = chikouReference.get(i);
        if (!Double.isNaN(reference)) {
            sum += above(close, reference);
            count++;
        }

        return 1.0 - sum / count;
    }

    /** 1 when {@code value} is above {@code other}, 0 below, 0.5 when equal. */
    private static double above(double value, double other) {
        return value > other ? 1.0 : value < other ? 0.0 : 0.5;
    }

    /** 1 above the band, 0 below it, 0.5 inside. */
    private static double above(double value, double top, double bottom) {
        return value > top ? 1.0 : value < bottom ? 0.0 : 0.5;
    }

    /** Series moved {@code shift} places to the right, NaN-padded at the start. */
    private static List<Double> shiftForward(List<Double> values, int shift) {
        var result = new ArrayList<Double>(Collections.nCopies(values.size(), Double.NaN));
        for (int i = shift; i < values.size(); i++) {
            result.set(i, values.get(i - shift));
        }
        return result;
    }
}
