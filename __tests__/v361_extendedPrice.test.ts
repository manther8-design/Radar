import { parseYahooChart } from "@/lib/engine/watchSnapshot";

describe("v3.6.1 extended-hours price", () => {
  const regT = Date.UTC(2026, 11, 1, 21, 0) / 1000; // 16:00 ET close
  const mk = (lastTs: number) => ({
    chart: { result: [{
      meta: { regularMarketPrice: 100, regularMarketTime: regT, previousClose: 98, regularMarketChangePercent: 2.04 },
      timestamp: [regT - 60, lastTs],
      indicators: { quote: [{ open: [100, 103], high: [100, 103], low: [100, 103], close: [100, 103], volume: [10, 5] }] },
    }] },
  });
  it("uses the pre-market bar instead of the frozen regular close", () => {
    const pre = Date.UTC(2026, 11, 2, 9, 43) / 1000; // 04:43 ET
    const r = parseYahooChart(mk(pre));
    expect(r.price).toBe(103);
    expect(r.session).toBe("pre");
    expect(r.changePct).toBeCloseTo(3, 5);
    expect(r.priceAt).toBe(pre * 1000);
  });
  it("keeps the regular price during the session", () => {
    const r = parseYahooChart(mk(regT));
    expect(r.price).toBe(100);
    expect(r.session).toBe("regular");
    expect(r.changePct).toBeCloseTo(2.04, 5);
  });
});
