# Stock Order Flow Terminal (stockflow)

نسخة من [order-flow-screener](https://github.com/zadescoxp/order-flow-screener) موجّهة **للأسهم** — Footprint، Time & Sales، CVD، Order Book، إشارات Scalp/Swing، وخطط صفقة (دخول/وقف/5 أهداف).

الوضع الافتراضي: **Stocks** (NVDA).

## التشغيل

```bash
npm install
cp .env.example .env.local   # اختياري للمفاتيح
npm run dev
```

افتح http://localhost:3000

`npm run dev` يستخدم **Webpack** افتراضياً (يعمل على Windows).  
إذا ظهر خطأ Turbopack / `next-swc.win32`، لا تستخدم `--turbopack` — نفّذ:

```bash
rmdir /s /q node_modules
del package-lock.json
npm install
npm run dev
```

### بيانات حية (موصى بها)

في `.env.local`:

```bash
NEXT_PUBLIC_FINNHUB_API_KEY=your_finnhub_key
NEXT_PUBLIC_POLYGON_API_KEY=your_polygon_key
```

- **Finnhub** أو **Polygon** → شريط صفقات أمريكي حي  
- بدون مفتاح → **Yahoo Demo** (طباعات تدريبية)  
- الرموز الدولية مثل `BRBI11.SA` تبقى على Demo  

التفاصيل: [docs/DATA_PROVIDERS.md](docs/DATA_PROVIDERS.md) · قائمة **Feed** داخل الترمينال.

## الأسواق

- **Stocks** — أسهم (الافتراضي) + اختيار المزود من قائمة Venue  
- Perp / Spot — كريبتو  
- FX — فوركس عبر Finnhub  

## ملاحظة

أداة تحليل فقط — لا تنفّذ صفقات. ليست توصية استثمارية.

## Added in the enhanced review build

- Per-target progress bars and heuristic target ETA estimates in the Trade Plan panel (based on ATR, chart timeframe and directional/choppy trend context).
- Watch Board ranking toggle: prioritize armed signals and stronger situation/vision scores without changing saved watchlist slot order.
- Local engine outcomes panel in Trend Odds with raw hit rate, sample count, and 95% Wilson lower-bound context. This is local signal-history statistics, not a calibrated forecast.
- Yahoo chart proxy short cache (20s), duplicate-request coalescing, input validation, upstream timeout, and stale-cache fallback (up to 5 minutes).
- Trade monitor guard: selected-symbol price updates cannot accidentally tick an open trade belonging to a different ticker.
- Added unit tests for ETA, progress, Wilson confidence, and sample-aware weighting helper.

See `docs/FEATURE_AUDIT_AR.md` for the full Arabic audit, limitations, and what is not included (live option-chain/strike/Greeks/GEX support).


## Phase 3.7 — Institutional Opportunity Engine

### Added
- Unified confluence panel combining Pre-Wave, Wave Vision, Smart Money, Force Flow and Crash Catch.
- Composite score, directional bias, Grade, active-engine agreement/conflict, and simplified regime label.
- Manual local outcome tracking for wins/losses with a descriptive win rate. This is not a backtest or predictive probability.
- Panel is visible in the main terminal view beneath the Footprint chart.

### Arabic quick guide
تجمع اللوحة محركات Pre-Wave وWave Vision وSmart Money وForce Flow وCrash Catch في تقييم واحد. الدرجة المركبة وتوافق المحركات والتعارض هي مؤشرات فرز وليست احتمال نجاح. سجل النتائج يدوي ومحلي، ولا يمثل اختبارًا تاريخيًا أو توقعًا. اللوحة تعمل على بيانات جلسة السهم الحالية، وليست ماسحًا مستقلًا لكل الرموز.


## Phase 3.8 — Institutional Multi-Stock Radar

- Adds an always-mounted multi-stock opportunity radar to the main terminal.
- Reuses the existing 20-symbol Yahoo OHLC watch scan and existing Smart Money, Crash Catch, Pre-Wave, Wave Vision, Pivot and Trend Odds analyses.
- Ranks symbols by directional confluence, agreement, early Pre-Wave readiness and a penalty for extended price moves.
- Adds filters for all / buy / sell / active opportunities and transition-based alerts (strong or early states only).
- Stores manual win/loss calibration counts locally in the browser.
- Important: this is an OHLC-derived ranking layer, not a direct institutional order-flow feed and not a statistical probability of winning. The watch scan refreshes on its existing 45-second interval and uses the project's Yahoo chart API route. Live exchange-grade data availability depends on that route and the configured provider.


## Equities Order Flow 4.0 foundation

See [docs/EQUITIES_ORDER_FLOW_PHASE4.md](docs/EQUITIES_ORDER_FLOW_PHASE4.md) for provider-neutral feed contracts, trade classification quality rules, and the live equity flow panel. This phase does not claim consolidated SIP coverage or exchange-native aggressor-side flags.


## Phase 4.1 → 6.0 — Order Flow Intelligence + Cheap Options Whale Hunter

**Equities (4.1–4.5):** validated NBBO quote cache, quote-based trade classification with tick-rule fallback (method recorded per print), Data Confidence score, multi-window delta / velocity / acceleration (5s → 15m, incremental ring buffers), relative large-trade detection and clusters, absorption, and multi-factor accumulation / distribution (POTENTIAL → CONFIRMED).

**Options (5.0–6.0):** Cheap Options Whale Hunter panel (scroll below the trade-flow panel, or open full screen): price buckets ($0.10–$0.30 default), DTE 3–45, sensitivity modes, Whale / Early / Acceleration / Explosion scores, separate Contract Quality, Trap and Lottery classification, dormant-awakening and lifecycle state machines, multi-strike & expiration clusters, premium flow, graded alerts with cooldown/dedup, signal explanations, options setup (analysis only), contract memory with outcome tracking, backtest & calibration engines.

### Data setup (Alpaca recommended — stocks + options, keys server-side)
```bash
# .env.local  — never commit this file
ALPACA_API_KEY_ID=...
ALPACA_API_SECRET_KEY=...
ALPACA_STOCK_FEED=iex            # sip on the paid plan
ALPACA_OPTIONS_FEED=indicative   # opra on the paid plan
NEXT_PUBLIC_ALPACA_ENABLED=true
```
Free feeds run in **TEST mode** (badges, `[TEST]` alerts, separate memory). Upgrade = change the two feed variables. See [docs/ALPACA_SETUP.md](docs/ALPACA_SETUP.md).
Massive (Polygon) is also supported: `MASSIVE_API_KEY` — see [docs/OPTIONS_PROVIDER_SETUP.md](docs/OPTIONS_PROVIDER_SETUP.md).
Without any provider the options panel shows **NO LIVE DATA** and nothing else.

### Verify locally
```bash
npm install
npm run lint
npx tsc --noEmit
npm test
npm run build
npm run dev
```

Full feature status, test results and known limitations: [docs/PHASE_4_1_TO_6_0.md](docs/PHASE_4_1_TO_6_0.md).

> الدرجات تصنيفات داخلية وليست احتمالات ربح. التنفيذ عند الـ Ask لا يعني فتح مركز، وحجم البريميوم لا يعني أموالاً جديدة. الأداة للتحليل فقط ولا تنفذ أوامر.


## v3.3 — Underlying flow for the whole watchlist · Telegram · Daily report
- **Underlying flow:** the server keeps a live order-flow engine for every options-watchlist symbol over the shared Alpaca stream (`/api/equities/flow`). Used for underlying confirmation and shown as a strip above the radar.
- **Telegram:** important alerts (EARLY WHALE, STRONG WHALE, EXIT WARNING by default) sent from the server — see [docs/TELEGRAM_SETUP.md](docs/TELEGRAM_SETUP.md).
- **Daily report:** «تقرير اليوم» tab (signals of the New York date and their MFE/MAE/time-to-peak, by Early-score bucket), CSV export, auto-sent to Telegram after the close.
- Alerts and reports require the scanner page to be open and running (server-side scanning is the next step).


## v3.4 — Delayed-feed fix · Hot Underlyings · Watchlist presets
- **Delayed feeds:** with indicative/15-min-delayed trades, trade-level contracts are evaluated at the data clock (now − 15 min), prints are inserted in time order, and snapshot volume is not double-counted once prints arrive. Large trades, repetition and microbursts now work in TEST mode (15 min late).
- **🔥 Hot Underlyings tab:** ranks watchlist stocks by options heat (unusual contracts, call/put dominance, 15-min volume growth, best Early score) and whether live equity flow confirms the direction. Click a stock to see its contracts.
- **Watchlist presets:** cheap-options universe (low-priced liquid stocks), mega caps, momentum, small caps.
- Chain polling slows automatically with longer watchlists to respect the free plan's request limit; contract reference data is cached 30 min.


## v3.5 — Cursor Radar 4.0 merged + news / earnings / MTF / sector / sizing in the options hunter
See [docs/MERGE_CURSOR_RADAR40.md](docs/MERGE_CURSOR_RADAR40.md). Watch screen now has: Radar 4.0 (early accumulation before breakouts), state alerts, walk-forward backtest, calibration & risk. The options hunter uses news timing, earnings-before-expiry risk, multi-timeframe and sector strength, and sizes positions from your risk settings.


## v3.6 — Watch Summary rows
Watch screen opens on **ملخص الصفوف**: one compact row (26 px) per stock with the trend on 8 timeframes (▲/▼/◆), a weighted lean (up/down + strength + how many engines agree), activation and invalidation prices of the current state (with distance %), Radar 4.0 score/timing/state, Target 1, RVOL, live trade flow, options activity, news, earnings countdown and data confidence. Click a symbol to change it, ✕ to remove, add new symbols (up to 40), sort and filter by lean.

## v3.6.1
- Watch summary prices: extended-hours (pre/post) price from the last Yahoo bar instead of the frozen regular close; live Alpaca price (<60 s) preferred, with a green dot; session tag and update age in the price cell; Yahoo refresh 30 s.
- 🐋 options launcher moved to bottom-right; Next.js dev badge moved to top-right.
- Alert pop-ups (right side) are off by default — re-enable from Alerts menu → Delivery → On-screen pop-ups. Alerts are still logged in the bell menu.

## v3.6.2
- Watch board: when the chart timeframe is hourly/daily (no extended-hours bars), the displayed price comes from the latest 1-minute print (incl. pre/post), refreshed every 30 s.

## v3.6.3
- Fix hydration mismatch on the watch summary (render-time clock moved to client state; fixed number locale).

## v3.6.4
- Fix QuotaExceededError: options contract memory capped at ~1.5 MB per key (60 score points, 400 contracts, shrinks automatically); all persisted stores use a safe storage that frees regenerable keys on quota errors and never crashes.

## v3.7.0
- New options provider: ThetaData (local Theta Terminal v3). Value plan = real-time snapshots (no TEST mode); Standard/Pro add trade-level prints. Preferred automatically over Alpaca indicative. See docs/THETADATA_SETUP.md.

## v3.8.0
- Analyst engine: 6 questions + risk review per contract → conviction, verdict (READY/WATCH/AVOID), thesis, "why this contract", risks, plan.
- Daily Top-10 board (new first tab in the options radar): keeps the 10 strongest ideas, replaces the weakest by a margin, tracks performance since entry, removed log, 10-day archive, Telegram on changes.
- Snapshot plans: estimated buy/sell from print position in the spread (shown with ~).
- ThetaData: IV and greeks computed locally (Black-Scholes).
- See docs/TOP10_ANALYST.md.

## v3.8.1
- Pin number/time formatting locales (en-US/en-GB) everywhere to avoid server/client mismatches on Arabic-locale systems.

## v3.8.2
- Fix hydration mismatch in the institutional radar: watch-board session cache is now applied after mount (only ready cards).

## v3.8.3
- Options provider errors: readable ThetaData 503 message (with terminal detail) and exponential back-off (5s→120s) instead of retrying every symbol every cycle.

## v3.8.4
- ThetaData: quote and OHLC snapshots are independent — one failing (e.g. no OHLC bar before the open) no longer fails the chain. Test with the real v3 payload shape.

## v3.8.5
- Options radar: sort by Volume, OI and Vol/OI (plus Arabic labels); click column headers (Volume, OI, Vol/OI, Prem Flow, Whale, Early, Accel, Quality) to sort high→low.

## v3.8.6
- Options hunter watchlist editor: symbol chips with ✕, add box (Enter/comma, paste lists), ready lists with Replace / Add, count n/25 and confirmation.
- Fix: changing the watchlist mid-cycle no longer lets the old cycle refill old symbols; the new list is scanned immediately.

## v3.9.0
- Entry signal for each Top-10 idea: WAIT / ARMED / GO / MISSED / BLOCKED with an underlying trigger (VWAP reclaim, 15-min / day breakout), 5 confirmations (4 needed), max entry price (no chasing), reward:risk ≥ 1.6, time/earnings blocks and position sizing from a dollar risk per trade. First GO is recorded and sent to Telegram; performance since the signal is tracked.
- Top-10 budget cap: contracts above $2.00 ($200) never enter.

## v4.0.0
- Top board: 10/20/30/50 ideas (default 50), max contract price setting (default $2 = $200), filters (GO / ARMED / calls / puts), live price + $/contract + update age.
- Fix: followed contracts no longer freeze when their price leaves the scan range (keep= ids on chain requests).
- Market day-type radar (SPY/QQQ/IWM + breadth): trend-down / trend-up / chop banner; blocks counter-trend entries, boosts with-trend ones, earlier entries on trend days; sound + notification + Telegram.
- GO signals: chime + browser notification + Telegram.

## v4.1.0
- Pre-market options session (Cboe GTH 07:30–09:25 ET) with stricter entry rules.
- Paper simulation of every GO (ask in, bid out) + performance tab (by hour/conviction/day type/session/symbol).
- Next-day OI confirmation, learning loop (bounded ±10 adjustments, calibration table).
- GEX levels (call/put walls, gamma flip), pre-market scanner (+Telegram 09:00 ET), FOMC/CPI entry blocks.
- See docs/HUNTING_LEVELS_1_2.md.

## v4.1.1
- Pre-market scanner: gap uses the same rule as the watch board (latest pre-market print vs last regular close; no gap until a pre-market trade exists); volume pace vs the previous day over the same pre-market window; smooth scoring (no more flat 40s); columns for last close, pre-market price + time and volume.

## v4.1.2
- Market panel always visible at the top of the options radar (all tabs): market direction with status when not yet computed, GEX levels for SPY/QQQ/stocks with "compute now"; GEX also refreshes outside the session (every 30 min).

## v4.2.0
- Live paper-trade dock (bottom-left, every screen): each automatic (simulated) entry with live P&L at the bid (% and $ per contract), stop→target progress bar, time held, stale-price warning, totals.
- On-screen alerts (+ sound, browser notification, Telegram) when a simulated trade opens, hits target, hits stop or exits on time; toggle in the dock.
- Performance tab: live P&L for open trades and a small-sample warning below 30 trades.

## v4.3.0
- Deeper learning: price paths + 4-day shadow tracking, exit tuning by replay (stop/target/time stop, apply per bucket), analyst-check weights, interaction features, recency weighting, auto-blocks for losing conditions (toggle), learning journal, GO-vs-board comparison.

## v4.4.0
- Fibonacci: today's latest impulse leg on the underlying → 6th entry confirmation (continuation from the 0.382–0.618 golden zone / counter-trend only after reclaiming 0.618), invalidation beyond 0.786, underlying targets (leg end, 1.272), levels shown on each idea.
- Diversification guard for GO signals: per stock, per correlated cluster (semis, megatech, software, crypto, index…), max open, max share in one direction (+15% on trend days) and max open risk; strongest approved first; exposure summary + settings on the board.

## v4.5.0
- Performance export: JSON bundle (all paper trades with features and price paths, OI checks, learned model, exit rules, journal, board archive, settings) for review, and a trades CSV (UTF-8 BOM for Excel).
