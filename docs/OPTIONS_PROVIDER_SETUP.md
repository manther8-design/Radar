# Options Provider Setup (Cheap Options Whale Hunter)

## 1. What is wired
| Capability | Provider | Route (server) | Vendor endpoint |
|---|---|---|---|
| Options chain snapshot (price, quote, last trade, volume, OI, IV, Greeks) | Massive (Polygon) | `GET /api/options/chain/{underlying}` | `/v3/snapshot/options/{underlying}` |
| Option trade prints + quotes for a contract | Massive (Polygon) | `GET /api/options/trades?contract=O:...&since=<ms>` | `/v3/trades/{ticker}`, `/v3/quotes/{ticker}` |
| Provider status (booleans only) | — | `GET /api/providers/status` | — |

The browser never sees the key. Routes validate inputs, rate-limit per client, follow `next_url`
only on the vendor host, and send the key as an `Authorization: Bearer` header (not in URLs).

## 2. Steps
1. Get an options-enabled plan at massive.com (formerly polygon.io).
2. Put `MASSIVE_API_KEY=...` in `.env.local` (server-side; **no** `NEXT_PUBLIC_`).
3. `npm run dev`, open the terminal, scroll to **Cheap Options Whale Hunter**, press **تشغيل الماسح**.
4. Check `GET /api/providers/status` → `options[0].configured: true`.

## 3. Plan differences the app handles explicitly
| Situation | What the app shows |
|---|---|
| No key | `NO LIVE DATA` — no contracts, no scores, no alerts |
| Plan without quotes | Quote fields stay empty; spread/ask-side factors marked *unavailable*; scores capped |
| Plan without trades | **Snapshot-only** badge; volume from day-volume deltas, no print sizes; Whale ≤ 60, Data Confidence ≤ 60 |
| 15-min delayed plan | `DELAYED` badge (read from vendor `timeframe`) and Data Confidence capped at 45 |
| 401/403 on trades | Trade polling disabled automatically; snapshot mode continues |

## 4. Rate limits
- Chain: every 20 s per watchlist symbol (up to 8 pages × 250 contracts each; narrow DTE if truncated).
- Trades/quotes: every 10 s for the top 8 candidates only.
- Local token bucket: `MASSIVE_MAX_REQUESTS_PER_SECOND` (default 5).

## 5. Adding another provider
Implement a normalizer that returns `OptionChainRow[]` / `OptionTrade[]` / `OptionQuote[]`
(`lib/options/types.ts`), add a server route (or reuse the existing ones behind a switch), and
register it in `ProviderRegistry` (`lib/providers/registry.ts`). Engines need no changes.

## 6. Important interpretation limits
- Ask-side execution ≠ opening a position. Open/close cannot be known from prints.
- Premium traded ≠ new money.
- Open interest is end-of-prior-day data.
- Scores are internal rankings, not probabilities of profit.
