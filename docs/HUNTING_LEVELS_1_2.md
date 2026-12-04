# v4.1: measure, learn, see more

## Pre-market options session
Since 19 Oct 2026, Cboe C1 trades select single-stock and ETF options from **07:30 to 09:25 ET**, and again 16:00–16:15. The radar handles the sessions as follows:
- **PRE** (07:30–09:25):
  - Scanning, the board and entry signals run. Which names are live is data-driven: a name counts when its chain has today's quotes and volume.
  - The underlying tape (VWAP, ranges) starts at 07:30.
  - Entries are blocked until 07:40, and whenever the spread is wider than 15%. There is no trend-day relaxation.
  - Every signal carries a "Limit orders only" note.
- **GAP** (09:25–09:30): blocked.
- **RTH**: normal rules.

## Paper simulation (`lib/options/paperSim.ts`)
- Every first GO is bought at the ASK. Exit is at the BID, on whichever comes first: target (2×), stop, or a time exit at 15:50 on the 3rd trading day / the day before expiry.
- Features stored with each trade: conviction, confirmations, day type, session, hour, direction, stock, DTE and premium buckets, passed checks, OI-confirmed.
- Stats are broken down by hour, conviction band, day type, session, direction and symbol. The page also shows the profit factor.

## Next-day OI (`lib/options/oiConfirm.ts`)
- Every board entry is watched. The day's volume is kept current. The next day: openedShare = (OI_next − OI_day) / volume.
  - ≥ 50%: opened
  - 15–50%: partial
  - < 15%: closing / day trading
- A confirmed opening gives that contract +6 conviction; a "closing" verdict gives −4.

## Learning (`lib/options/learning.ts`)
- Active after 30 closed paper trades.
- Each feature value has a win-rate lift vs the base rate, shrunk toward the base rate (prior 10). A value needs at least 8 trades to count.
- Conviction adjustment = Σ lift × 40, capped at ±10. The reasons are shown on the card.
- Calibration table: the real win rate per conviction band.

## GEX (`lib/options/gex.ts`, `/api/options/gex/[underlying]`)
- Needs ThetaData (all strikes + OI) and Alpaca for the spot price. Gamma is computed locally.
- Per strike: γ·OI·100·S²·1%, with calls positive and puts negative.
- Levels: call wall, put wall, and the gamma flip (cumulative zero crossing).
- Refreshed every 10 min, in the background, for SPY, QQQ and the board's stocks.
- Shown in the market banner and as entry notes (walls as targets, negative vs positive gamma). These are approximate levels.

## Pre-market scanner (`lib/options/premarket.ts`)
- Runs automatically 04:00–09:30 ET every 5 min, and on demand.
- Universe: the watchlist plus 32 liquid names.
- Score inputs:
  - gap vs yesterday's close
  - pre-market volume vs yesterday's first 30 minutes
  - earnings today
  - yesterday's OI-confirmed openings
  - options already trading pre-market
- One button applies the top 15 as the watchlist. A Telegram summary goes out at 09:00 ET.

## Catalysts (`lib/options/catalysts.ts`)
- FOMC decision days (Fed calendar, revised 12 Nov 2026): 2026-12-09; 2027-01-27, 03-17, 04-28, 06-09, 07-28, 09-15, 11-17. The 2027-10-27 meeting has no decision.
- CPI releases (BLS): 2026-12-10; 2027-01-13, 02-11, 03-10, 04-13, 05-12, 06-10, 07-14, 08-11, 09-14, 10-14, 11-10, 12-10.
- New entries are blocked from 15 min before to 20 min after a release. The board shows today's and tomorrow's events.
