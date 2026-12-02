import type { MarketType, Venue } from "@/lib/types/market";

export type AssetClass = "crypto" | "forex" | "stocks";

export interface VenueConfig {
  venue: Venue;
  assetClass: AssetClass;
  marketType: MarketType;
  websocketUrl: string;
  formatSymbol: (symbol: string) => string;
}

const forexSymbol = (symbol: string) => symbol.replace("/", "_").toUpperCase();
const finnhubForexSymbol = (symbol: string) => `OANDA:${forexSymbol(symbol)}`;
const stockSymbol = (symbol: string) => symbol.toUpperCase().replace(/\s+/g, "");

export const VENUE_CONFIG: Record<Venue, VenueConfig | undefined> = {
  "binance-futures": undefined,
  "binance-spot": undefined,
  "bybit-futures": undefined,
  "bybit-spot": undefined,
  "okx-futures": undefined,
  "okx-spot": undefined,
  "bitget-futures": undefined,
  "bitget-spot": undefined,
  hyperliquid: undefined,
  deribit: undefined,
  "coinbase-spot": undefined,
  "finnhub-forex": {
    venue: "finnhub-forex",
    assetClass: "forex",
    marketType: "forex",
    websocketUrl: "wss://ws.finnhub.io",
    formatSymbol: finnhubForexSymbol,
  },
  "finnhub-stocks": {
    venue: "finnhub-stocks",
    assetClass: "stocks",
    marketType: "stocks",
    websocketUrl: "wss://ws.finnhub.io",
    formatSymbol: stockSymbol,
  },
  "polygon-stocks": {
    venue: "polygon-stocks",
    assetClass: "stocks",
    marketType: "stocks",
    websocketUrl: "wss://socket.polygon.io/stocks",
    formatSymbol: (symbol: string) => stockSymbol(symbol).replace(/\..*$/, ""),
  },
  "alpaca-stocks": {
    venue: "alpaca-stocks",
    assetClass: "stocks",
    marketType: "stocks",
    // Browser connects to the app's own SSE relay; Alpaca keys stay server-side.
    websocketUrl: "/api/equities/stream",
    formatSymbol: (symbol: string) => stockSymbol(symbol).replace(/\..*$/, ""),
  },
  "demo-stocks": {
    venue: "demo-stocks",
    assetClass: "stocks",
    marketType: "stocks",
    websocketUrl: "",
    formatSymbol: stockSymbol,
  },
};

export const FOREX_SYMBOLS = ["EUR/USD", "GBP/USD", "USD/JPY", "AUD/USD", "USD/CAD"] as const;

export const STOCK_SYMBOLS = [
  "NVDA",
  "TSLA",
  "AMZN",
  "AAPL",
  "MSFT",
  "META",
  "GOOGL",
  "AMD",
  "AVGO",
  "NFLX",
  "COIN",
  "PLTR",
  "INTC",
  "BABA",
  "SPY",
  "QQQ",
  "IWM",
  "DIA",
  "ORCL",
  "CRM",
  "UBER",
  "SHOP",
  "SQ",
  "PYPL",
  "DIS",
  "BA",
  "JPM",
  "GS",
  "XOM",
  "CVX",
  "COST",
  "WMT",
  "NKE",
  "SNOW",
  "ARM",
  "SMCI",
  "MSTR",
  "RIOT",
  "MARA",
  "BRBI11.SA",
] as const;

/**
 * Yahoo-style tickers: AAPL, BRK.B, BRBI11.SA, 7203.T, ^GSPC
 * Allows digits and exchange suffixes (.SA, .L, .TO, .T, …).
 */
export function isValidStockSymbol(symbol: string): boolean {
  const s = symbol.trim().toUpperCase();
  if (s.length < 1 || s.length > 24) return false;
  if (s.includes("/")) return false;
  if (/(USDT|USDC)$/.test(s)) return false; // crypto pairs belong to Perp/Spot
  return /^(\^)?[A-Z0-9][A-Z0-9._-]*(\.[A-Z]{1,4})?$/.test(s);
}

export function normalizeStockSymbol(symbol: string): string {
  return symbol.trim().toUpperCase().replace(/\s+/g, "");
}

/** Best-effort currency from Yahoo-style suffix. */
export function currencyForStockSymbol(symbol: string): string {
  const s = normalizeStockSymbol(symbol);
  if (s.endsWith(".SA")) return "BRL";
  if (s.endsWith(".L") || s.endsWith(".LON")) return "GBP";
  if (s.endsWith(".T") || s.endsWith(".TYO")) return "JPY";
  if (s.endsWith(".HK")) return "HKD";
  if (s.endsWith(".TO") || s.endsWith(".V")) return "CAD";
  if (s.endsWith(".AX")) return "AUD";
  if (s.endsWith(".DE") || s.endsWith(".PA") || s.endsWith(".MI") || s.endsWith(".AS")) return "EUR";
  return "USD";
}

export function stockListingLabel(symbol: string): string {
  const s = normalizeStockSymbol(symbol);
  if (s.endsWith(".SA")) return "B3 · BRL";
  if (s.endsWith(".L")) return "LSE";
  if (s.endsWith(".T")) return "TSE · JPY";
  if (s.endsWith(".HK")) return "HKEX";
  if (s.endsWith(".TO")) return "TSX · CAD";
  if (s.includes(".")) return "Intl equity";
  return "US Stock";
}

export function isForexVenue(venue: Venue): boolean {
  return VENUE_CONFIG[venue]?.assetClass === "forex";
}

export function isStocksVenue(venue: Venue): boolean {
  return VENUE_CONFIG[venue]?.assetClass === "stocks";
}

/** Prefer live US tape when keyed; international tickers (*.SA, *.L, …) stay on Demo/Yahoo. */
export function preferredStocksVenue(symbol?: string): Venue {
  const intl = Boolean(symbol && symbol.includes("."));
  if (intl) return "demo-stocks";
  if (process.env.NEXT_PUBLIC_ALPACA_ENABLED === "true") return "alpaca-stocks";
  if (process.env.NEXT_PUBLIC_FINNHUB_API_KEY) return "finnhub-stocks";
  if (process.env.NEXT_PUBLIC_POLYGON_API_KEY) return "polygon-stocks";
  return "demo-stocks";
}

export type StocksFeedId = "alpaca" | "finnhub" | "polygon" | "demo";

export interface StocksFeedInfo {
  id: StocksFeedId;
  venue: Venue;
  label: string;
  quality: "live" | "demo";
  configured: boolean;
  blurb: string;
  docsUrl: string;
}

/** Catalog of stock data feeds the terminal can use (for UI + docs). */
export function listStocksFeeds(): StocksFeedInfo[] {
  return [
    {
      id: "alpaca",
      venue: "alpaca-stocks",
      label: process.env.NEXT_PUBLIC_ALPACA_STOCK_FEED === "sip" ? "Alpaca SIP" : "Alpaca IEX",
      quality: "live",
      configured: process.env.NEXT_PUBLIC_ALPACA_ENABLED === "true",
      blurb: "Trades + NBBO quotes via a server-side relay (keys never reach the browser). IEX = free, single venue; SIP = paid, all US exchanges.",
      docsUrl: "https://docs.alpaca.markets/docs/real-time-stock-pricing-data",
    },
    {
      id: "finnhub",
      venue: "finnhub-stocks",
      label: "Finnhub",
      quality: "live",
      configured: Boolean(process.env.NEXT_PUBLIC_FINNHUB_API_KEY),
      blurb: "US equity trades over WebSocket. Good starter live tape.",
      docsUrl: "https://finnhub.io/docs/api/websocket-trades",
    },
    {
      id: "polygon",
      venue: "polygon-stocks",
      label: "Polygon.io",
      quality: "live",
      configured: Boolean(process.env.NEXT_PUBLIC_POLYGON_API_KEY),
      blurb: "US equity trades (IEX/SIP depending on plan). Stronger market data quality.",
      docsUrl: "https://polygon.io/docs/stocks/ws_stocks_trades",
    },
    {
      id: "demo",
      venue: "demo-stocks",
      label: "Yahoo Demo",
      quality: "demo",
      configured: true,
      blurb: "Synthetic prints from Yahoo last price — practice only, not true exchange tape.",
      docsUrl: "https://finance.yahoo.com/",
    },
  ];
}
