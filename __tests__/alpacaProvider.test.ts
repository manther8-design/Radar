import {
  normalizeAlpacaStockMessages, normalizeAlpacaOptionChain, normalizeAlpacaOptionTrades, rfc3339ToMs, toAlpacaOptionSymbol,
  optionsFeedMode, isTestFeed, nyDate,
} from "@/lib/providers/alpaca/normalize";
import { coverageForSource } from "@/lib/store/equityFlowStore";
import { OptionsHunterEngine } from "@/lib/options/hunterEngine";
import { OptionsAlertEngine } from "@/lib/options/alertEngine";
import { venueSupports } from "@/lib/adapters/capabilities";
import { T0 } from "./helpers/optionsFixtures";

const iso = (ms: number) => new Date(ms).toISOString().replace("Z", "123456Z").replace(/\.(\d{3})123456Z$/, ".$1123456Z");

describe("Alpaca stock stream normalizer", () => {
  it("parses control, trade and quote messages and rejects malformed ones", () => {
    const b = normalizeAlpacaStockMessages([
      { T: "success", msg: "connected" }, { T: "success", msg: "authenticated" },
      { T: "subscription", trades: ["AAPL"], quotes: ["AAPL"] },
      { T: "t", S: "aapl", p: 190.12, s: 100, t: "2026-03-02T15:00:00.123456789Z", x: "V", c: ["@"], i: 52 },
      { T: "q", S: "AAPL", bp: 190.1, bs: 3, ap: 190.13, as: 5, t: "2026-03-02T15:00:00.120Z" },
      { T: "t", S: "AAPL", p: 0, s: 1, t: "2026-03-02T15:00:00Z" },
      { T: "error", code: 406, msg: "connection limit exceeded" },
    ], "iex");
    expect(b.control.map((c) => c.kind)).toEqual(["connected", "authenticated", "subscription", "error"]);
    expect(b.control[3]).toMatchObject({ code: 406 });
    expect(b.trades).toHaveLength(1);
    expect(b.trades[0]).toMatchObject({ symbol: "AAPL", price: 190.12, size: 100, exchange: "IEX", timestamp: Date.UTC(2026, 2, 2, 15, 0, 0, 123) });
    expect(b.quotes[0]).toMatchObject({ bid: 190.1, ask: 190.13, venue: "IEX", source: "alpaca-iex" });
    expect(b.rejected).toBe(1);
  });
  it("parses nanosecond RFC-3339 timestamps", () => {
    expect(rfc3339ToMs("2026-03-02T15:00:00.987654321Z")).toBe(Date.UTC(2026, 2, 2, 15, 0, 0, 987));
    expect(rfc3339ToMs("nope")).toBeNull();
  });
  it("marks IEX as single venue and SIP as consolidated", () => {
    expect(coverageForSource("alpaca-stocks", "IEX")).toBe("single-venue");
    expect(coverageForSource("alpaca-stocks", "SIP")).toBe("consolidated");
    expect(venueSupports("alpaca-stocks", "AAPL", "stocks")).toBe(true);
  });
});

describe("Alpaca options normalizer", () => {
  const snapshots = {
    snapshots: {
      XYZ260320C00025000: {
        latestQuote: { t: iso(T0), bp: 0.21, bs: 10, ap: 0.23, as: 12, ax: "C", bx: "C", c: "A" },
        latestTrade: { t: iso(T0 - 2000), p: 0.22, s: 5, x: "C", c: "I" },
        greeks: { delta: 0.3, gamma: 0.07, theta: -0.01, vega: 0.02, rho: 0.001 },
        impliedVolatility: 0.62,
        dailyBar: { t: new Date(Date.UTC(2026, 2, 2, 5)).toISOString(), v: 840, c: 0.22, o: 0.2, h: 0.25, l: 0.19, n: 30, vw: 0.21 },
      },
      XYZ260320P00020000: { latestQuote: { t: iso(T0), bp: 0.3, ap: 0.2 } }, // crossed → quote null
      XYZ1260320C00025000: { latestQuote: { t: iso(T0), bp: 0.1, ap: 0.12 } }, // adjusted root, no size → rejected
      garbage: {},
    },
    next_page_token: null,
  };
  const contracts = [
    { symbol: "XYZ260320C00025000", type: "call", strike_price: "25", expiration_date: "2026-03-20", size: "100", open_interest: "3100", open_interest_date: "2026-02-27" },
  ];
  it("merges snapshots with contract reference data (OI, size)", () => {
    const n = normalizeAlpacaOptionChain(snapshots, contracts, T0, "indicative", 24.4);
    expect(n.rows).toHaveLength(2);
    expect(n.rejected).toBe(2);
    const c = n.rows.find((r) => r.contract.right === "call")!;
    expect(c.contract).toMatchObject({ id: "O:XYZ260320C00025000", multiplier: 100, strike: 25 });
    expect(c.openInterest).toBe(3100);
    expect(c.dayVolume).toBe(840);
    expect(c.quote).toMatchObject({ bid: 0.21, ask: 0.23 });
    expect(c.underlyingPrice).toBe(24.4);
    const p = n.rows.find((r) => r.contract.right === "put")!;
    expect(p.quote).toBeNull();
    expect(p.openInterest).toBeNull(); // no reference row → unknown, not zero
  });
  it("labels the free indicative feed as delayed and opra as live", () => {
    expect(normalizeAlpacaOptionChain(snapshots, contracts, T0, "indicative").mode).toBe("delayed");
    expect(normalizeAlpacaOptionChain(snapshots, contracts, T0, "opra").mode).toBe("live");
    expect(optionsFeedMode("indicative")).toBe("delayed");
    expect(isTestFeed("iex", "indicative")).toEqual({ stocks: true, options: true });
    expect(isTestFeed("sip", "opra")).toEqual({ stocks: false, options: false });
  });
  it("ignores a daily bar from a previous New York session", () => {
    const old = JSON.parse(JSON.stringify(snapshots));
    old.snapshots.XYZ260320C00025000.dailyBar.t = new Date(Date.UTC(2026, 1, 27, 5)).toISOString();
    expect(normalizeAlpacaOptionChain(old, contracts, T0, "opra").rows.find((r) => r.contract.right === "call")!.dayVolume).toBeNull();
    expect(nyDate(Date.UTC(2026, 2, 3, 3))).toBe("2026-03-02"); // 22:00 ET still Mar 2
  });
  it("rejects reference data that contradicts the symbol", () => {
    const bad = [{ ...contracts[0], strike_price: "26" }];
    expect(normalizeAlpacaOptionChain(snapshots, bad, T0, "opra").rows.some((r) => r.contract.right === "call")).toBe(false);
  });
  it("normalizes option trades and symbol formats", () => {
    const t = normalizeAlpacaOptionTrades({ trades: { XYZ260320C00025000: [
      { t: iso(T0 + 2000), p: 0.24, s: 20, x: "C", c: "I" }, { t: iso(T0 + 1000), p: 0.23, s: 10, x: "C" }, { t: iso(T0), p: -1, s: 1 },
    ] }, next_page_token: null }, "indicative");
    expect(t.trades.map((x) => x.price)).toEqual([0.23, 0.24]);
    expect(t.rejected).toBe(1);
    expect(t.trades[0].contractId).toBe("O:XYZ260320C00025000");
    expect(toAlpacaOptionSymbol("O:XYZ260320C00025000")).toBe("XYZ260320C00025000");
  });
});

describe("TEST mode end-to-end", () => {
  it("caps confidence for indicative data and tags alerts as TEST", () => {
    const n = normalizeAlpacaOptionChain({ snapshots: { XYZ260320C00025000: { latestQuote: { t: iso(T0), bp: 0.2, ap: 0.22 }, dailyBar: { t: new Date(Date.UTC(2026, 2, 2, 5)).toISOString(), v: 3 } } } }, [], T0, "indicative");
    const h = new OptionsHunterEngine({ mode: "ultra-early" });
    h.setFeedStatus({ provider: "alpaca-options", mode: "delayed", connected: true, tradeLevel: true, quotes: true, greeks: false, lastEventAt: T0, latencyMs: 100, testMode: true });
    h.ingestChain(n.rows, T0);
    const row = h.evaluate(T0).rows[0];
    expect(row.dataConfidence.score).toBeLessThanOrEqual(45);
    const a = new OptionsAlertEngine();
    // Any alert produced from this feed must carry test=true.
    const alerts = a.process([{ ...row, metrics: { ...row.metrics, isUnusual: true } }], h.getConfig(), T0, "alpaca-options", true);
    expect(alerts.every((x) => x.test)).toBe(true);
  });
});
