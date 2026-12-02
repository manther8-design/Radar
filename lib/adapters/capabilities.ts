import type { MarketType, Venue, VenueSelection } from "@/lib/types/market";
import {
  FOREX_SYMBOLS,
  isForexVenue,
  isStocksVenue,
  isValidStockSymbol,
  normalizeStockSymbol,
} from "@/lib/config/venues";
import { CRYPTO_SYMBOLS } from "@/lib/config/instruments";

const PERPETUAL_SYMBOLS = CRYPTO_SYMBOLS;
const SPOT_SYMBOLS = CRYPTO_SYMBOLS;

const VENUE_SYMBOLS: Partial<Record<Venue, readonly string[]>> = {
  deribit: ["BTCUSDT", "ETHUSDT"],
  "coinbase-spot": CRYPTO_SYMBOLS.filter((symbol) => symbol !== "TRXUSDT"),
};

const FOREX_VENUES: Venue[] = ["finnhub-forex"];

function stocksVenueOrder(): Venue[] {
  const ordered: Venue[] = [];
  if (process.env.NEXT_PUBLIC_ALPACA_ENABLED === "true") ordered.push("alpaca-stocks");
  if (process.env.NEXT_PUBLIC_FINNHUB_API_KEY) ordered.push("finnhub-stocks");
  if (process.env.NEXT_PUBLIC_POLYGON_API_KEY) ordered.push("polygon-stocks");
  ordered.push("demo-stocks");
  // Keep unconfigured live venues visible so the Data feed menu can explain them.
  if (!process.env.NEXT_PUBLIC_FINNHUB_API_KEY) ordered.push("finnhub-stocks");
  if (!process.env.NEXT_PUBLIC_POLYGON_API_KEY) ordered.push("polygon-stocks");
  if (process.env.NEXT_PUBLIC_ALPACA_ENABLED !== "true") ordered.push("alpaca-stocks");
  return Array.from(new Set(ordered));
}

const STOCKS_VENUES: Venue[] = stocksVenueOrder();

/** Live US tape venues only work on plain US tickers (no .SA / .L suffix). */
function isUsListedSymbol(symbol: string): boolean {
  return !normalizeStockSymbol(symbol).includes(".");
}

export function venueSupports(
  venue: Venue,
  symbol: string,
  marketType: MarketType
): boolean {
  const normalized = symbol.toUpperCase();
  if (marketType === "forex") {
    return (
      isForexVenue(venue) &&
      FOREX_SYMBOLS.includes(symbol.replace("_", "/") as (typeof FOREX_SYMBOLS)[number])
    );
  }
  if (marketType === "stocks") {
    if (!isStocksVenue(venue) || !isValidStockSymbol(normalizeStockSymbol(normalized))) return false;
    if (venue === "finnhub-stocks" || venue === "polygon-stocks") {
      return isUsListedSymbol(normalized);
    }
    return true; // demo-stocks handles US + international Yahoo symbols
  }
  if (isForexVenue(venue) || isStocksVenue(venue)) return false;
  const allowed = VENUE_SYMBOLS[venue];
  if (allowed && !allowed.includes(normalized)) return false;
  if (marketType === "perpetual" && venue.includes("spot")) return false;
  if (
    marketType === "spot" &&
    (venue.includes("futures") || venue === "hyperliquid" || venue === "deribit")
  ) {
    return false;
  }
  if (marketType === "perpetual" && !PERPETUAL_SYMBOLS.includes(normalized)) return false;
  if (marketType === "spot" && !SPOT_SYMBOLS.includes(normalized)) return false;
  return true;
}

export function venuesForSelection(
  selection: VenueSelection,
  marketType: MarketType,
  symbol: string
): Venue[] {
  const venues: Venue[] =
    marketType === "forex"
      ? FOREX_VENUES
      : marketType === "stocks"
        ? STOCKS_VENUES
        : marketType === "perpetual"
          ? [
              "binance-futures",
              "bybit-futures",
              "okx-futures",
              "hyperliquid",
              "bitget-futures",
              "deribit",
            ]
          : ["binance-spot", "coinbase-spot", "okx-spot", "bybit-spot", "bitget-spot"];
  if (selection !== "all-perps" && selection !== "all-spot") return [selection];
  return venues.filter((venue) => venueSupports(venue, symbol, marketType));
}

export function stocksVenuesForPicker(): { value: Venue; label: string; ready: boolean }[] {
  return [
    {
      value: "alpaca-stocks",
      label: process.env.NEXT_PUBLIC_ALPACA_STOCK_FEED === "sip" ? "Alpaca SIP" : "Alpaca IEX",
      // Keys live server-side; this public flag only says the server has them configured.
      ready: process.env.NEXT_PUBLIC_ALPACA_ENABLED === "true",
    },
    {
      value: "finnhub-stocks",
      label: "Finnhub",
      ready: Boolean(process.env.NEXT_PUBLIC_FINNHUB_API_KEY),
    },
    {
      value: "polygon-stocks",
      label: "Polygon",
      ready: Boolean(process.env.NEXT_PUBLIC_POLYGON_API_KEY),
    },
    { value: "demo-stocks", label: "Yahoo Demo", ready: true },
  ];
}
