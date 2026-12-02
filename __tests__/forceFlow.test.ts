import { detectForceFlow } from "@/lib/engine/forceFlow";
import type { NormalizedLiquidation, OpenInterestPoint } from "@/lib/types/market";

function liq(
  side: "long" | "short",
  quoteVolume: number,
  timestamp: number,
): NormalizedLiquidation {
  return {
    id: `l-${side}-${timestamp}-${quoteVolume}`,
    venue: "bybit-futures",
    symbol: "BTCUSDT",
    timestamp,
    localTimestamp: timestamp,
    price: 90000,
    quantity: quoteVolume / 90000,
    quoteVolume,
    side,
  };
}

describe("detectForceFlow", () => {
  it("stays idle without liquidations or OI history", () => {
    const r = detectForceFlow({ liquidations: [], oiHistory: [], now: 1_000_000 });
    expect(r.armed).toBe(false);
    expect(r.score).toBe(0);
  });

  it("arms on long liquidation cascade", () => {
    const now = 2_000_000;
    const liquidations = [
      liq("long", 120_000, now - 10_000),
      liq("long", 80_000, now - 20_000),
      liq("long", 60_000, now - 30_000),
      liq("short", 5_000, now - 15_000),
    ];
    const r = detectForceFlow({ liquidations, oiHistory: [], now });
    expect(r.longLiqUsd).toBeGreaterThan(200_000);
    expect(r.side).toBe("sell");
    expect(r.factors.some((f) => f.id.startsWith("liq-"))).toBe(true);
  });

  it("flags OI divergence on rising price with falling OI", () => {
    const now = 3_000_000;
    const oiHistory: OpenInterestPoint[] = [];
    for (let i = 0; i < 40; i++) {
      oiHistory.push({
        time: now - (40 - i) * 10_000,
        openInterest: 1000 - i * 2,
        price: 90_000 + i * 20,
      });
    }
    const flowBars = oiHistory.map((p, i) => ({
      time: p.time,
      open: p.price,
      high: p.price + 5,
      low: p.price - 5,
      close: p.price,
      volume: 10,
      buyVolume: 6,
      sellVolume: 4,
      delta: 2,
      cvd: i * 2,
      trades: 4,
    }));
    const r = detectForceFlow({
      liquidations: [],
      oiHistory,
      flowBars,
      now,
    });
    expect(r.oiChangePct).not.toBeNull();
    expect(r.oiChangePct!).toBeLessThan(0);
  });

  it("scores spot tape proxies without liquidations", () => {
    const now = 4_000_000;
    const flowBars = Array.from({ length: 40 }, (_, i) => {
      const t = now - (40 - i) * 8_000;
      const sellHeavy = true;
      return {
        time: t,
        open: 100 - i * 0.05,
        high: 100.2 - i * 0.05,
        low: 99.5 - i * 0.05,
        close: 99.8 - i * 0.05,
        volume: 100,
        buyVolume: sellHeavy ? 25 : 75,
        sellVolume: sellHeavy ? 75 : 25,
        delta: sellHeavy ? -50 : 50,
        cvd: -i * 40,
        trades: 10,
      };
    });
    const r = detectForceFlow({
      liquidations: [],
      oiHistory: [],
      flowBars,
      now,
      spotMode: true,
    });
    expect(r.spotProxy).toBe(true);
    expect(r.longLiqUsd).toBe(0);
    expect(r.factors.some((f) => f.id.startsWith("spot-"))).toBe(true);
    expect(r.score).toBeGreaterThan(0);
  });
});
