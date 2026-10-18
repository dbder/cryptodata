package nl.debo.cryptodata.tools;

import java.util.List;
import java.util.concurrent.CompletableFuture;

/**
 * Where the list of markets to analyse comes from: the exchange's live
 * market list ({@link BitvavoClient}), or anything else that yields
 * {@link Market}s — a fixed list for a test, a filtered view of another
 * source. Implementations return the markets sorted by symbol.
 */
@FunctionalInterface
public interface MarketSource {

    CompletableFuture<List<Market>> getMarketsAsync();
}
