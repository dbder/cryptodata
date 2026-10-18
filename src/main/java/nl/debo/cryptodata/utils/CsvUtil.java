package nl.debo.cryptodata.utils;

import nl.debo.cryptodata.tools.CryptoAnalysis;
import nl.debo.cryptodata.tools.PairSymbols;
import nl.debo.cryptodata.tools.ResultRow;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Reads and writes the
 * {@code symbol,name,interval,begin,time,close,rsi,stochRsi,k,d,macd,macdSignal,macdHistogram,madr,macdStat,tenkan,kijun,senkouA,senkouB,ichimokuStat}
 * CSV produced by {@link CryptoAnalysis}. The column layout is fixed; an
 * indicator that was left out of the run has an empty cell, which reads back
 * as {@link Double#NaN}. Older files have no name column (the ticker then
 * doubles as name) and may end with a news headline column (possibly
 * containing commas); it is parsed with a field limit and discarded.
 */
public final class CsvUtil {

    public static final String HEADER = "symbol,name,interval,begin,time,close,rsi,stochRsi,k,d,macd,macdSignal,macdHistogram,madr,macdStat,tenkan,kijun,senkouA,senkouB,ichimokuStat";

    /** Widest historical layout: the current columns plus the old news column. */
    private static final int MAX_FIELD_COUNT = 21;

    /** An interval cell such as {@code 1d}, {@code 1W} or {@code 1M}: tells the name column apart from the interval. */
    private static final Pattern INTERVAL = Pattern.compile("\\d+[mhdwWM]");

    private CsvUtil() {
    }

    /**
     * Creates the CSV with a header row if it does not exist yet.
     */
    public static void ensureHeader(Path csvPath) throws IOException {
        if (!Files.exists(csvPath)) {
            Files.writeString(csvPath, HEADER + System.lineSeparator(), StandardOpenOption.CREATE);
        }
    }

    /**
     * Appends the given rows to the CSV file. NaN indicator values (left out
     * of the run) are written as empty cells.
     */
    public static void appendResultRows(Path csvPath, List<ResultRow> results) {
        try (var writer = Files.newBufferedWriter(csvPath, StandardCharsets.UTF_8,
                StandardOpenOption.CREATE, StandardOpenOption.APPEND)) {
            for (var r : results) {
                var csvLine = String.join(",",
                        r.symbol(),
                        r.name(),
                        r.interval(),
                        r.begin(),
                        r.time(),
                        String.format(Locale.US, "%.2f", r.close()),
                        cell(r.rsi()),
                        cell(r.stochRsi()),
                        cell(r.k()),
                        cell(r.d()),
                        cell(r.macd()),
                        cell(r.macdSignal()),
                        cell(r.macdHistogram()),
                        cell(r.madr()),
                        cell(r.macdStat()),
                        cell(r.tenkan()),
                        cell(r.kijun()),
                        cell(r.senkouA()),
                        cell(r.senkouB()),
                        cell(r.ichimokuStat())
                );
                writer.write(csvLine);
                writer.newLine();
            }
        } catch (IOException e) {
            System.err.println(ConsoleColor.orange("Error writing to CSV: " + e.getMessage()));
        }
    }

    /** Four-decimal cell, or empty for NaN. */
    private static String cell(double value) {
        return Double.isNaN(value) ? "" : String.format(Locale.US, "%.4f", value);
    }

    /**
     * Parses the CSV into {@link ResultRow} values. The first line
     * is treated as a header and skipped; malformed lines are reported and skipped.
     * Empty indicator cells read back as NaN. Older files are accepted: a
     * missing name column falls back to the pair's base coin ({@code BTC}),
     * missing MACD numbers default to zero, missing madr/macdStat to the
     * neutral 0.5, missing Ichimoku values to NaN (not part of that run),
     * and the news column that older layouts end with is discarded.
     */
    public static List<ResultRow> readResultRows(Path csvPath) throws IOException {
        var rows = new ArrayList<ResultRow>();
        var lines = Files.readAllLines(csvPath);

        for (int i = 1; i < lines.size(); i++) {
            String line = lines.get(i).strip();
            if (line.isEmpty()) {
                continue;
            }

            String[] f = line.split(",", MAX_FIELD_COUNT);
            if (f.length < 8) {
                System.err.println(ConsoleColor.orange("Skipping malformed line " + (i + 1) + ": " + line));
                continue;
            }

            // The newest layout carries the coin name at index 1 and the
            // interval at index 2; older layouts have the interval at index 1.
            // Decided per line, so a day's file that started in the old
            // layout and got new-layout rows appended still reads back.
            String name = PairSymbols.base(f[0]);
            if (!isInterval(f[1]) && isInterval(f[2])) {
                name = f[1];
                var rest = new ArrayList<>(java.util.Arrays.asList(f));
                rest.remove(1);
                f = rest.toArray(String[]::new);
            }

            // Newer layouts have the Dutch begin date at index 2 and the
            // ISO time at index 3; every older layout has the numeric close
            // at index 3. The layout is decided by parsing.
            String begin = "";
            if (!isNumeric(f[3])) {
                begin = f[2];
                var rest = new ArrayList<>(java.util.Arrays.asList(f));
                rest.remove(2);
                f = rest.toArray(String[]::new);
            }

            // madr, macdStat and the Ichimoku columns, when present, are the
            // numeric fields after macdHistogram. A non-numeric field there is
            // the news column of an older layout; from that point on the rest
            // of the line is news and is discarded.
            int tailCells = countCells(f, 11, 7);
            double madr = tailCells > 0 ? parseCell(f[11]) : 0.5;
            double macdStat = tailCells > 1 ? parseCell(f[12]) : 0.5;
            double[] ichimoku = new double[5];
            for (int c = 0; c < ichimoku.length; c++) {
                ichimoku[c] = tailCells > 2 + c ? parseCell(f[13 + c]) : Double.NaN;
            }

            rows.add(new ResultRow(
                    f[0],
                    name,
                    f[1],
                    begin,
                    f[2],
                    Double.parseDouble(f[3]),
                    parseCell(f[4]),
                    parseCell(f[5]),
                    parseCell(f[6]),
                    parseCell(f[7]),
                    f.length > 8 ? parseCell(f[8]) : 0.0,
                    f.length > 9 ? parseCell(f[9]) : 0.0,
                    f.length > 10 ? parseCell(f[10]) : 0.0,
                    madr,
                    macdStat,
                    ichimoku[0],
                    ichimoku[1],
                    ichimoku[2],
                    ichimoku[3],
                    ichimoku[4]
            ));
        }

        return rows;
    }

    /**
     * How many consecutive numeric (or empty) cells start at {@code from},
     * at most {@code max}: the line ends or the old news column begins
     * where the count stops.
     */
    private static int countCells(String[] f, int from, int max) {
        int count = 0;
        while (count < max && from + count < f.length && isCell(f[from + count])) {
            count++;
        }
        return count;
    }

    /** A number, or NaN for an empty cell (indicator left out of the run). */
    private static double parseCell(String value) {
        return value.isEmpty() ? Double.NaN : Double.parseDouble(value);
    }

    /** True for a numeric or empty cell — anything but the free-text news column of old files. */
    private static boolean isCell(String value) {
        return value.isEmpty() || isNumeric(value);
    }

    private static boolean isInterval(String value) {
        return INTERVAL.matcher(value).matches();
    }

    private static boolean isNumeric(String value) {
        try {
            Double.parseDouble(value);
            return true;
        } catch (NumberFormatException e) {
            return false;
        }
    }
}
