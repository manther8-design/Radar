import {
  applyPriceToPlan,
  buildTradePlan,
  closePlanManual,
  unrealizedR,
} from "@/lib/engine/tradePlan";

describe("buildTradePlan", () => {
  it("builds entry, stop and five targets for a long", () => {
    const plan = buildTradePlan({
      symbol: "NVDA",
      side: "buy",
      entry: 100,
      tickSize: 0.01,
      atr: 1,
    });
    expect(plan.targets).toHaveLength(5);
    expect(plan.stop).toBeLessThan(plan.entry);
    expect(plan.targets[0].price).toBeGreaterThan(plan.entry);
    expect(plan.targets.map((t) => t.rr)).toEqual([1, 2, 3, 4, 5]);
    expect(plan.stopMovedToBe).toBe(false);
  });

  it("mirrors levels for a short", () => {
    const plan = buildTradePlan({
      symbol: "NVDA",
      side: "sell",
      entry: 100,
      tickSize: 0.01,
      atr: 1,
    });
    expect(plan.stop).toBeGreaterThan(plan.entry);
    expect(plan.targets[0].price).toBeLessThan(plan.entry);
  });
});

describe("applyPriceToPlan", () => {
  it("moves stop to breakeven on TP1 and trails on later TPs", () => {
    const plan = buildTradePlan({
      symbol: "NVDA",
      side: "buy",
      entry: 100,
      tickSize: 0.01,
      atr: 1,
      atrMult: 1,
      minRiskPct: 0,
    });
    // Force clean 1R risk
    const risk = plan.risk;
    const tp1 = plan.targets[0].price;

    const afterTp1 = applyPriceToPlan(plan, tp1);
    expect(afterTp1.targets[0].hit).toBe(true);
    expect(afterTp1.stopMovedToBe).toBe(true);
    expect(afterTp1.stop).toBe(plan.entry);

    const afterTp2 = applyPriceToPlan(afterTp1, plan.targets[1].price);
    expect(afterTp2.targets[1].hit).toBe(true);
    expect(afterTp2.stop).toBe(plan.targets[0].price);

    // Stop trailed to TP1 — only prices above TP1 stay open.
    const stillOpen = applyPriceToPlan(afterTp2, plan.targets[0].price + 0.05);
    expect(stillOpen.status).toBe("open");
    void risk;

    const stoppedOut = applyPriceToPlan(afterTp2, plan.targets[0].price - 0.01);
    expect(stoppedOut.status).toBe("closed");
    expect(stoppedOut.closeReason).toBe("stop");
  });

  it("closes on TP5", () => {
    let plan = buildTradePlan({
      symbol: "NVDA",
      side: "buy",
      entry: 100,
      tickSize: 0.01,
      atr: 1,
      atrMult: 1,
      minRiskPct: 0,
    });
    for (const t of plan.targets) {
      plan = applyPriceToPlan(plan, t.price);
    }
    expect(plan.status).toBe("closed");
    expect(plan.closeReason).toBe("tp5");
    expect(plan.targets.every((t) => t.hit)).toBe(true);
  });

  it("supports manual close and R multiple", () => {
    const plan = buildTradePlan({
      symbol: "NVDA",
      side: "buy",
      entry: 100,
      tickSize: 0.01,
      atr: 2,
      atrMult: 1,
      minRiskPct: 0,
    });
    expect(unrealizedR(plan, 102)).toBeCloseTo(1, 5);
    expect(closePlanManual(plan).closeReason).toBe("manual");
  });
});
