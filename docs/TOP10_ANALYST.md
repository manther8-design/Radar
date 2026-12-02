# Top-10 board & options analyst (v3.8)

## Analyst — how a contract is judged
Every active contract is checked with six questions and a risk review, and gets a conviction score from 0 to 100:

| Question | Max points | Inputs |
|---|---|---|
| Is this new money? | 25 | Vol/OI, volume vs the contract's own baseline, premium anomaly |
| Bought or sold? | 15 | Buy share of the last 15 min (real with trade prints, **estimated** on snapshot plans) |
| Does the stock agree? | 15 | Underlying confirmation, multi-timeframe bias, equity flow |
| Easy to trade? | 15 | Spread, bid present, contract quality |
| Is the needed move realistic? | 15 | Breakeven move vs the move implied by IV before expiry |
| Is the timing right? | 10 | Activity phase; how far the premium already ran since the activity began |
| Risks | penalties | Trap, earnings before expiry, theta burn, delta < 0.08, < 2 DTE, market regime |
| Strikes clustered together | +3 to +5 | Unusual activity on nearby strikes in the same direction |

Verdicts:
- **READY**: conviction 70 or more and no failed check.
- **AVOID**: any of these:
  - trap risk
  - wide spread or no bid
  - real selling
  - needed move more than 2.5× the expected move
  - exhausted
  - conviction below 35
- **WATCH**: everything else.

For the best contract of each stock and direction, it explains **why this strike/expiry** beat the others (spread, needed move, new money, buy share, trap signals).

## Daily Top-10
- Built only from live (non-TEST) data during 09:30–16:00 New York time. Saved for the whole day.
- One idea per stock and direction. A clearly stronger strike of the same idea upgrades the entry (+5).
- At most 2 entries per stock. An idea needs conviction 55+ to enter.
- When the list is full, a newcomer replaces the weakest entry only if it is 5+ points stronger. An AVOID entry counts at half strength.
- The board tracks each contract's performance since it entered (mid price): now and best.
- The **Removed** list keeps the entries that left today, with the reason.
- The archive keeps the last 10 days.
- Telegram sends a message on each change (on/off toggle on the page).

## Estimated buy/sell (snapshot plans)
For each snapshot volume increase, the app checks where the latest print sat inside the bid/ask:
- top quarter of the spread → buy
- bottom quarter → sell
- otherwise → neutral

It is only applied when the print is new since the previous snapshot. Estimated values are shown with `~`. They are never mixed into the quote-classified ask-side statistics, and they carry less weight in the analyst.

## Locally computed IV / greeks
Black-Scholes values computed from the quote mid, the underlying price and DTE (r = 4%). A price outside model bounds returns no value instead of a guess. This approximation is accurate enough for choosing a strike. It is less precise for very cheap contracts, where a one-cent tick moves IV a lot.
