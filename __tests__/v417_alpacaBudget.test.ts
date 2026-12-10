// The hub plans subscriptions inside the plan's symbol budget (no live socket in tests).
import { alpacaStockHub } from "@/lib/server/alpacaStockHub";

describe("v4.17 Alpaca symbol budget", () => {
  it("keeps the chart symbol with quotes and stays within budget", () => {
    const hub = alpacaStockHub() as unknown as { wants: Map<string, { quotes: number; priority: number }>; refs: Map<string, number>; budget: number; plan: () => { trades: Set<string>; quotes: Set<string>; dropped: string[] } };
    hub.budget = 30;
    const syms = ["SPY","QQQ","NVDA","TSLA","AAPL","AMD","COIN","NOW","QCOM","MU","CRWV","CRWD","MSTR","META","AMZN","GOOGL","MSFT"];
    for (const s of syms) { hub.wants.set(s, { quotes: 1, priority: 1 }); hub.refs.set(s, 1); }
    hub.wants.set("NVDA", { quotes: 2, priority: 2 });
    const p = hub.plan();
    expect(p.trades.size + p.quotes.size).toBeLessThanOrEqual(30);
    expect(p.trades.has("NVDA") && p.quotes.has("NVDA")).toBe(true);
    expect(p.trades.size).toBe(17);
    hub.budget = 10;
    const q = hub.plan();
    expect(q.trades.size + q.quotes.size).toBeLessThanOrEqual(10);
    expect(q.quotes.has("NVDA")).toBe(true);
    expect(q.dropped.length).toBe(17 - q.trades.size);
    hub.wants.clear(); hub.refs.clear();
  });
});
