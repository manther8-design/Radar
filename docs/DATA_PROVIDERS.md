# Stock data providers

stockflow can run on **Demo** (Yahoo) or a **live US tape**.

## Built-in

| Feed | Env var | Quality | Notes |
|------|---------|---------|--------|
| Yahoo Demo | — | Practice | Synthetic prints from last price. OK for UI/testing. |
| Finnhub | `NEXT_PUBLIC_FINNHUB_API_KEY` | Live US trades | Easy WebSocket trades. Free tier limits apply. |
| Polygon.io | `NEXT_PUBLIC_POLYGON_API_KEY` | Live US trades | IEX on lower plans; full SIP on paid. |

Priority when switching to Stocks: **Finnhub → Polygon → Demo**.  
Tickers with an exchange suffix (`BRBI11.SA`, `BP.L`, …) always use **Demo**.

## Paid platforms worth considering (external)

| Platform | Best for | Order-flow fit |
|----------|----------|----------------|
| **Polygon.io** | US stocks trades/quotes | Already wired |
| **Finnhub** | US trades + FX | Already wired |
| **Databento** | Exchange-grade historical + live | Best quality; custom adapter |
| **Alpaca** | Broker + IEX/SIP market data | Good for automation later |
| **Tiingo** | End-of-day / IEX | Weaker for footprint |
| **Twelve Data** | Multi-asset quotes | Quotes more than tape |
| **Intrinio / Xignite** | Institutional APIs | Enterprise pricing |
| **Interactive Brokers** | Broker feed | Complex; TWS/Gateway |
| **DXFeed / Bookmap / Jigsaw** | Pro order-flow UIs | Not drop-in APIs |

## Setup

```bash
cp .env.example .env.local
# paste key(s)
npm run dev
```

Then open **Feed** in the top bar and pick **Finnhub** or **Polygon** in the venue menu.
