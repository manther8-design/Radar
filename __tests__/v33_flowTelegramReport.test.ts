import { UnderlyingFlowBook } from "@/lib/marketdata/underlyingFlowBook";
import { esc, formatAlert, formatReport, parseAlertTypes, DEFAULT_TELEGRAM_TYPES } from "@/lib/notify/telegramFormat";
import { buildDailyReport, nyTradingDate, reportToCsv } from "@/lib/options/dailyReport";
import type { MemoryRecord } from "@/lib/options/contractMemory";
import type { OptionsAlert } from "@/lib/options/alertEngine";

const T = Date.UTC(2026, 2, 2, 15, 0, 0); // 10:00 New York

describe("Multi-symbol underlying flow book", () => {
  it("keeps independent flow per symbol and returns null before any print", () => {
    const b = new UnderlyingFlowBook("single-venue", "alpaca-iex");
    expect(b.summary("NVDA", T)).toBeNull();
    for (let i = 0; i < 60; i++) {
      const t = T + i * 1000;
      b.ingestQuote({ symbol: "NVDA", timestamp: t, bid: 150, ask: 150.02, bidSize: 5, askSize: 5, source: "alpaca-iex" });
      b.ingestTrade({ symbol: "NVDA", timestamp: t + 1, price: 150.02, size: 100 }); // at ask → buys
      b.ingestQuote({ symbol: "TSLA", timestamp: t, bid: 300, ask: 300.05, bidSize: 5, askSize: 5, source: "alpaca-iex" });
      b.ingestTrade({ symbol: "TSLA", timestamp: t + 1, price: 300, size: 100 }); // at bid → sells
    }
    const n = b.summary("NVDA", T + 60_000)!, s = b.summary("TSLA", T + 60_000)!;
    expect(n.imbalance60).toBeGreaterThan(0.9);
    expect(s.imbalance60).toBeLessThan(-0.9);
    expect(n.coverage).toBe("single-venue");
    expect(n.dataMode).toBe("live");
    expect(n.quoteClassifiedPct).toBe(100);
    expect(b.symbols().sort()).toEqual(["NVDA", "TSLA"]);
    b.drop("TSLA");
    expect(b.summary("TSLA")).toBeNull();
  });
  it("ignores invalid prints", () => {
    const b = new UnderlyingFlowBook("single-venue", "alpaca-iex");
    b.ingestTrade({ symbol: "X", timestamp: T, price: -1, size: 10 });
    expect(b.summary("X", T)).toBeNull();
  });
});

const alert = (o: Partial<OptionsAlert> = {}): OptionsAlert => ({
  id: "a1", type: "EARLY WHALE", contractId: "O:XYZ260320C00025000", label: "XYZ 2026-03-20 25 C", underlying: "XYZ", strike: 25,
  expiration: "2026-03-20", dte: 18, premium: 0.22, whale: 72, early: 81, acceleration: 55, quality: 70, trap: 12,
  confirmation: "Moderate Confirmation", state: "EARLY WHALE", activitySummary: "Vol 5m 1200 (6.4× baseline)",
  triggerReasons: ["Volume Anomaly: 6.4× <baseline>"], negatives: ["IV elevated"], timestamp: T, dataSource: "alpaca-options",
  dataConfidence: 45, escalation: false, test: true, ...o,
});

describe("Telegram formatting", () => {
  it("escapes HTML and marks TEST alerts", () => {
    expect(esc("<b>&")).toBe("&lt;b&gt;&amp;");
    const msg = formatAlert(alert());
    expect(msg).toContain("[TEST]");
    expect(msg).toContain("EARLY WHALE");
    expect(msg).toContain("&lt;baseline&gt;");
    expect(msg).not.toContain("<baseline>");
    expect(msg).toContain("ليس توصية");
    expect(formatAlert(alert({ test: false }))).not.toContain("[TEST]");
  });
  it("parses alert type filters with safe defaults", () => {
    expect(parseAlertTypes(undefined)).toEqual(DEFAULT_TELEGRAM_TYPES);
    expect(parseAlertTypes("whale trap, early whale, bogus")).toEqual(["WHALE TRAP", "EARLY WHALE"]);
    expect(parseAlertTypes("bogus")).toEqual(DEFAULT_TELEGRAM_TYPES);
  });
});

function rec(id: string, at: number, entry: number, peak: number, trough: number, last: number, early: number): MemoryRecord {
  return {
    contractId: id, underlying: "XYZ", right: "call", strike: 25, expiration: "2026-03-20", firstDiscoveryAt: at, firstUnusualAt: at,
    initial: { premium: entry, volume: 100, openInterest: 1000, iv: 0.6, spreadPct: 8, delta: 0.3, underlyingPrice: 24, dte: 18, otmPct: 3, whale: 60, early, acceleration: 50, trap: 10, quality: 60, dataConfidence: 45, volumeRatio5m: 4, largeTrades15m: 2, tradeLevel: false, whaleFactors: {}, earlyFactors: {} },
    performance: { horizons: {}, priceAtClose: null, peakPremium: peak, peakAt: at + 20 * 60_000, troughPremium: trough, mfePct: (peak / entry - 1) * 100, maePct: (trough / entry - 1) * 100, timeToPeakMs: 20 * 60_000, drawdownFromPeakPct: 0, lastPrice: last, lastAt: at + 3600_000, completed: false },
    scoreHistory: [], lifecycleEvents: [], dataSource: "test",
  };
}

describe("Daily report", () => {
  const records = [
    rec("O:XYZ260320C00025000", T, 0.2, 0.5, 0.18, 0.4, 80),
    rec("O:XYZ260320C00026000", T + 60_000, 0.2, 0.22, 0.08, 0.09, 55),
    rec("O:XYZ260320C00027000", T + 120_000, 0.1, 0.32, 0.1, 0.3, 75),
    rec("O:XYZ260320C00028000", Date.UTC(2026, 2, 3, 15), 0.2, 0.9, 0.2, 0.9, 90), // next day
  ];
  it("summarizes only the requested New York date", () => {
    const r = buildDailyReport(records, "2026-03-02", true);
    expect(r.totalSignals).toBe(3);
    expect(r.reached100).toBe(2);
    expect(r.collapsed).toBe(1);
    expect(r.top[0].mfePct).toBeCloseTo(220, 5);
    expect(r.hitRate100Pct).toBeNull(); // small sample
    expect(r.byEarly.find((b) => b.bucket === "Early ≥ 70")).toMatchObject({ count: 2, reached100: 2 });
    expect(r.note).toContain("TEST");
  });
  it("uses the New York trading date, not UTC", () => {
    expect(nyTradingDate(Date.UTC(2026, 2, 3, 2))).toBe("2026-03-02"); // 21:00 ET on Mar 2
  });
  it("exports CSV and formats a Telegram report", () => {
    const r = buildDailyReport(records, "2026-03-02", false);
    const csv = reportToCsv(r).split("\n");
    expect(csv).toHaveLength(4);
    expect(csv[0]).toContain("mfe_pct");
    const tg = formatReport(r);
    expect(tg).toContain("تقرير 2026-03-02");
    expect(tg).not.toContain("[TEST]");
  });
});

import { underlyingHeat, WATCHLIST_PRESETS } from "@/lib/options/heat";
import { OptionsHunterEngine } from "@/lib/options/hunterEngine";
import { contract, chainRow, quote, trade, underlying, T0 as H0, MIN } from "./helpers/optionsFixtures";

describe("Underlying heat (hunting aid)", () => {
  it("ranks the underlying with call-side unusual activity and aligned equity flow first", () => {
    const h = new OptionsHunterEngine({ mode: "aggressive" });
    h.setFeedStatus({ provider: "t", mode: "live", connected: true, tradeLevel: true, quotes: true, greeks: true, lastEventAt: H0, latencyMs: 50 });
    const hot = [contract("O:XYZ260320C00025000"), contract("O:XYZ260320C00026000")];
    const cold = [contract("O:ABC260320C00025000"), contract("O:ABC260320P00020000")];
    for (let i = 0; i <= 120; i++) {
      const t = H0 + i * 30_000;
      h.ingestChain([...hot, ...cold].map((c) => chainRow(c, t, { dayVolume: 3 })), t);
      h.setUnderlying(underlying("XYZ", t)); h.setUnderlying(underlying("ABC", t, { flow: null as never }));
    }
    let t = H0 + 61 * MIN;
    for (const c of hot) for (let i = 0; i < 8; i++) { h.ingestQuote(quote(c, t + i * 5000 - 100, 0.2, 0.22)); h.ingestTrade(trade(c, t + i * 5000, 0.22, 200)); }
    t += 60_000;
    const flows = { XYZ: { symbol: "XYZ", timestamp: t, lastPrice: 24.5, trades60: 50, imbalance60: 0.4, imbalance300: 0.35, deltaVelocity: 10, volumeMultiple: 2, accumulation: "POTENTIAL", distribution: "NONE", absorptionSide: "none", largeBuys: 2, largeSells: 0, flowScore: 60, dataConfidence: 80, dataMode: "live", coverage: "single-venue", quoteClassifiedPct: 90 } as const };
    const heat = underlyingHeat(h.evaluate(t).rows, flows as never);
    expect(heat[0].underlying).toBe("XYZ");
    expect(heat[0].direction).toBe("bullish");
    expect(heat[0].equity?.aligned).toBe(true);
    expect(heat[0].huntScore).toBeGreaterThan(heat[1].huntScore + 20);
    expect(heat[1].reasons).toContain("لا يوجد تدفق حي للسهم");
  });
  it("ships watchlist presets within the free stream symbol budget", () => {
    for (const p of Object.values(WATCHLIST_PRESETS)) expect(p.symbols.length).toBeLessThanOrEqual(25);
  });
});

import { ContractState } from "@/lib/options/contractState";
import { computeContractMetrics } from "@/lib/options/metrics";
import { underlyingConfirmation, trapScore, riskLevel, earlyScore, accelerationScore, earningsBeforeExpiry } from "@/lib/options/scoring";

describe("v3.5 — news, earnings, MTF and sector in the options hunter", () => {
  const build = (extra: Record<string, unknown>) => {
    const c = contract("O:XYZ260320C00025000");
    const s = new ContractState(c, H0);
    for (let i = 0; i <= 120; i++) s.ingestChainRow(chainRow(c, H0 + i * 30_000, { dayVolume: 3, iv: 1.1 }));
    const now = H0 + 75 * MIN;
    s.markUnusual(now - 4 * MIN);
    for (let i = 0; i < 8; i++) { s.ingestQuote(quote(c, now - 4 * MIN + i * 20_000 - 100, 0.2, 0.22)); s.ingestTrade(trade(c, now - 4 * MIN + i * 20_000, 0.22, 300)); }
    return computeContractMetrics(s, now, { ...underlying("XYZ", now), ...extra });
  };
  it("flags earnings before expiry as risk and IV-crush trap", () => {
    const m = build({ earningsAt: H0 + 5 * 86_400_000 });
    expect(earningsBeforeExpiry(m).before).toBe(true);
    const uc = underlyingConfirmation(m, "call");
    expect(trapScore(m, "call", uc).triggers).toContain("Earnings Before Expiry (IV crush risk)");
    expect(riskLevel(m, 60, trapScore(m, "call", uc), 80).reasons.join(" ")).toContain("Earnings");
    const after = build({ earningsAt: H0 + 40 * 86_400_000 });
    expect(earningsBeforeExpiry(after).before).toBe(false);
  });
  it("adds MTF and sector strength to underlying confirmation", () => {
    const base = underlyingConfirmation(build({}), "call").score;
    const withCtx = underlyingConfirmation(build({ mtf: { bias: "BULLISH", alignmentScore: 80, bullish: 4, bearish: 0, total: 5 }, sector: { etf: "XLK", nameAr: "تقنية", rsVsSector: 1.2, sectorChangePct: 0.3 } }), "call");
    expect(withCtx.score).toBeGreaterThan(base);
    expect(withCtx.reasons.join(" ")).toContain("Multi-timeframe");
  });
  it("discounts Early score when activity follows a fresh headline", () => {
    const score = (extra: Record<string, unknown>) => {
      const m = build(extra);
      const uc = underlyingConfirmation(m, "call");
      return earlyScore(m, "call", { passedAwakening: true, exhaustion: false, uc, accel: accelerationScore(m) });
    };
    const quiet = score({ catalyst: { recent: false, tone: "UNCLEAR", ageHours: null, categoryAr: null, title: null } });
    const news = score({ catalyst: { recent: true, tone: "POSITIVE", ageHours: 1, categoryAr: "عقود", title: "XYZ wins contract" } });
    expect(news.score).toBeLessThan(quiet.score);
    expect(news.caps.join(" ")).toContain("Published news");
  });
});
