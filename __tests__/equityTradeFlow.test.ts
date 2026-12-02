import { EquityTradeFlowEngine } from "@/lib/engine/equityTradeFlow";

describe("EquityTradeFlowEngine", () => {
  it("classifies trades against quote bid/ask with higher confidence", () => {
    const engine=new EquityTradeFlowEngine();
    const a=engine.ingest({symbol:"AAPL",timestamp:1000,price:101,size:100,bid:100.9,ask:101,source:"test"});
    expect(a.buyVolume).toBe(100);
    expect(a.sideCoveragePct).toBe(100);
    expect(a.confidence).toBe(95);
  });

  it("uses tick-rule fallback and reports lower confidence", () => {
    const engine=new EquityTradeFlowEngine();
    engine.ingest({symbol:"MSFT",timestamp:1000,price:50,size:100,source:"test"});
    const a=engine.ingest({symbol:"MSFT",timestamp:1100,price:50.1,size:80,source:"test"});
    expect(a.buyVolume).toBe(80);
    expect(a.confidence).toBe(45);
  });

  it("tracks cumulative delta without counting unknown-side volume", () => {
    const engine=new EquityTradeFlowEngine();
    engine.ingest({symbol:"NVDA",timestamp:1000,price:100,size:10});
    engine.ingest({symbol:"NVDA",timestamp:1100,price:101,size:20});
    const a=engine.ingest({symbol:"NVDA",timestamp:1200,price:100,size:5});
    expect(a.delta).toBe(15);
    expect(a.cumulativeDelta).toBe(15);
    expect(a.unknownVolume).toBe(10);
  });

  it("rejects invalid prints", () => {
    const engine=new EquityTradeFlowEngine();
    expect(()=>engine.ingest({symbol:"",timestamp:1,price:10,size:1})).toThrow("Invalid trade print");
  });
});
