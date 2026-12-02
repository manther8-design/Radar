# ThetaData setup (real-time options, from $40/month)

ThetaData serves data through **Theta Terminal**, a small Java program that runs on
your computer and exposes a local REST API (`http://127.0.0.1:25503/v3`). The app
calls that local API from its server routes. No ThetaData key is stored in the app.

## Steps
1. Subscribe at thetadata.net (Options **Value** is enough to start).
2. Install **Java 21+**.
3. Download Theta Terminal (v3) and start it with your ThetaData login
   (follow the instructions on thetadata.net). Keep it running while the app runs.
4. Check it works: open
   `http://127.0.0.1:25503/v3/option/snapshot/quote?symbol=AAPL&expiration=*&format=json`
   in your browser during market hours.
5. In `.env.local`:
   ```
   THETADATA_ENABLED=true
   THETADATA_PLAN=value
   ```
6. Restart `npm run dev`. The options radar shows provider `thetadata`, mode LIVE,
   and no TEST badge.

## What each plan gives the radar
| Plan | Chain snapshots (bid/ask, day volume, OI) | Trade-level prints |
|---|---|---|
| Value | Real-time. Whale/microburst detection uses snapshot volume deltas. | No |
| Standard / Pro | Real-time | Yes (`THETADATA_PLAN=standard`) |

Notes
- Greeks / IV are not requested on Value (stay empty, never invented).
- The underlying price comes from Alpaca (free IEX) when Alpaca keys are set.
- Theta Terminal must run on the **same machine** as the app's server. For Render
  you'd need the terminal on the server too, so ThetaData is best for running locally.
- If the terminal is closed the radar shows ERROR "Theta Terminal not reachable".
