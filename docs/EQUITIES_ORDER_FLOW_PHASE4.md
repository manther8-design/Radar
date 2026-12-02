# Equities live-data architecture

## Current implementation (Phase 4.0 foundation)

- `lib/providers/equities/contracts.ts` defines provider-neutral trade, quote, depth, capability and coverage contracts.
- `lib/engine/equityTradeFlow.ts` normalizes print flow into buy/sell/unknown volume, delta, cumulative delta, trade velocity, relative volume, large-print activity and a conservative early-accumulation watch score.
- `lib/store/equityFlowStore.ts` keeps per-symbol in-memory engine state.
- `MarketDataManager` forwards actual stock prints into the engine.
- `EquityTradeFlowPanel` displays the active symbol's flow metrics.

## Important data-quality rules

1. Finnhub and Polygon trade prints do not necessarily include an exchange-confirmed aggressor flag. The current engine uses quote test when bid/ask are explicitly supplied; otherwise it uses a tick-rule inference and labels its confidence as lower.
2. Stock adapters use tick-rule side inference when no quote is supplied. Phase 4 removes the fabricated top-of-book previously emitted from prints; stock order-book panels now remain unpopulated unless a provider supplies genuine quote/depth events.
3. Yahoo Demo synthesizes prints from delayed/summary prices. Demo mode is for UI and algorithm testing only.
4. `volumeMultiple` and early accumulation need a rolling baseline to warm up. A blank/zero baseline is not a bearish signal.
5. L2/L3 capability declarations are not proof of a user's entitlement. Configure a provider only after verifying the exact dataset, venues, plan and live licenses.

## Phase 4.1–4.5 update

- Polygon stocks WS now subscribes to `Q.` (NBBO) as well as `T.`; quotes are validated (crossed, locked, zero, stale, wide, future) in `lib/marketdata/quotes.ts` before use.
- Classification: at/above ask → buy, at/below bid → sell, near-touch / half-spread with lower confidence, midpoint → neutral; tick rule only when no usable quote. Each print records `sideMethod`.
- Multi-window flow (5s…15m), relative large trades, absorption and accumulation/distribution: see `docs/PHASE_4_1_TO_6_0.md`.
- Declare feed coverage with `NEXT_PUBLIC_EQUITY_COVERAGE`; single-venue data is never presented as SIP.

## Next integration step

Implement a server-side provider adapter for the chosen vendor, stream real trades and real quotes, then pass each trade with the latest valid quote into `EquityTradeFlowEngine.ingest`. Do not expose paid vendor credentials in `NEXT_PUBLIC_*` variables for production. Use server-side environment variables and an authenticated WebSocket/SSE relay.
