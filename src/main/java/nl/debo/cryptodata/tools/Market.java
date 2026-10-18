package nl.debo.cryptodata.tools;

/**
 * One tradable market of an exchange: the market code in the exchange's own
 * format ({@code "BTC-EUR"}) and the full name of the coin it trades
 * ({@code "Bitcoin"}), so reports can show both.
 */
public record Market(String symbol, String name) {

    public Market {
        if (symbol == null || symbol.isBlank()) {
            throw new IllegalArgumentException("Market symbol must not be blank");
        }
        // The name goes into a comma-separated CSV: keep it to one field.
        name = (name == null || name.isBlank()) ? PairSymbols.base(symbol) : name.replace(',', ' ').strip();
    }
}
