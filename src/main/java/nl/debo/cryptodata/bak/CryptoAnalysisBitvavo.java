package nl.debo.cryptodata.bak;

import nl.debo.cryptodata.KlineHistoryImportBitvavo;
import nl.debo.cryptodata.tools.BitvavoClient;
import nl.debo.cryptodata.tools.CryptoAnalysis;
import nl.debo.cryptodata.tools.DerivedInterval;
import nl.debo.cryptodata.tools.Indicator;
import nl.debo.cryptodata.tools.KlineHistoryImporter;
import nl.debo.cryptodata.tools.LocalKlineSource;
import nl.debo.cryptodata.utils.FileUtil;

import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;

/**
 * Entry point: the {@link CryptoAnalysis} pipeline fed from the local candle
 * store instead of the live API. The {@link LocalKlineSource} carries a
 * {@link KlineHistoryImporter}, so each requested market/interval CSV in
 * {@code output/klines-bitvavo/} is created or brought up to date on demand —
 * only the combinations the analysis actually uses are touched. Run
 * {@link KlineHistoryImportBitvavo} to refresh the whole store.
 *
 * <p>The markets come straight from Bitvavo: every market quoted in EUR
 * that is trading at the moment of the run, with the coin's full name for
 * the report (see {@link BitvavoClient#getMarketsAsync()}). A coin that
 * Bitvavo lists or delists shows up or disappears on the next run, nothing
 * to maintain by hand.</p>
 *
 * <p>Which indicators the run reports on comes from the {@code indicators}
 * resource: any combination of RSI,
 * STOCH-RSI, K, D, MACD, MADR and ICHIMOKU, one per line (see {@link Indicator}). A file
 * of the same name next to the application overrides the resource.</p>
 *
 * <p>Besides the exchange intervals the run adds a two-day view: {@code 2d}
 * candles merged from pairs of daily candles ({@link DerivedInterval#twoDays()}),
 * analysed with the same indicators. Bitvavo has no such interval itself,
 * so it is derived from the {@code 1d} store. Those rows sit between the
 * other intervals on the first XLSX tab (per symbol 1M, 1W, 2d, 1d) and are
 * repeated on their own second tab ("2d Results"); the CSV lists them with
 * interval {@code 2d}.</p>
 *
 * <p>Reports land in {@code output/data-bitvavo-local<date>.csv/.xlsx}, so a
 * run of {@link CryptoAnalysisBitvavo} on the same day can be compared
 * against them one to one.</p>
 */
public final class CryptoAnalysisBitvavo {

    private static final List<String> INTERVALS = List.of("1d", "1W", "1M");
    /** Intervals computed from the ones above instead of fetched: the two-day statistics tab. */
    private static final List<DerivedInterval> DERIVED_INTERVALS = List.of(DerivedInterval.twoDays());
    /** Resource / file naming the indicators to report on, one per line. */
    private static final String INDICATORS_FILE = "indicators";

    private CryptoAnalysisBitvavo() {
    }

    public static void main(String[] args) throws Exception {
        Path klinesDir = FileUtil.applicationDir().resolve("output/klines-bitvavo");
        var bitvavo = new BitvavoClient();

        new CryptoAnalysis(
                new LocalKlineSource(klinesDir, new KlineHistoryImporter(bitvavo, klinesDir)),
                bitvavo,
                INTERVALS,
                DERIVED_INTERVALS,
                Indicator.readSelection(CryptoAnalysisBitvavo.class, INDICATORS_FILE),
                "data-bitvavo-local",
                LocalDate.now()
        ).run();
    }
}
