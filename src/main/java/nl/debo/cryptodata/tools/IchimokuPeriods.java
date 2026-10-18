package nl.debo.cryptodata.tools;

/**
 * The four numbers that define an Ichimoku Cloud: the lookback windows of the
 * Tenkan-sen (conversion line), the Kijun-sen (base line) and the Senkou Span
 * B, and the displacement with which the cloud is projected forward (and the
 * Chikou Span backward). The classic setting is 9 / 26 / 52 / 26.
 */
public record IchimokuPeriods(int tenkan, int kijun, int senkouB, int displacement) {

    public IchimokuPeriods {
        if (tenkan <= 0 || kijun <= 0 || senkouB <= 0 || displacement < 0) {
            throw new IllegalArgumentException("Ichimoku periods must be positive, displacement non-negative");
        }
    }

    /** Hosoda's original parameters: 9 / 26 / 52, displaced 26 candles. */
    public static IchimokuPeriods standard() {
        return new IchimokuPeriods(9, 26, 52, 26);
    }

    /** Candles needed before the first complete cloud exists at the current candle. */
    public int warmup() {
        return Math.max(senkouB, kijun) + displacement;
    }
}
