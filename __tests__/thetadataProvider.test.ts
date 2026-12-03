import {
  flattenThetaResponse, normalizeThetaChain, normalizeThetaTrades, nyWallToMs, thetaRowTime, thetaStrike, thetaRight, thetaExpiration,
} from "@/lib/providers/thetadata/normalize";

const NOW = Date.UTC(2026, 11, 2, 16, 0); // 11:00 ET, Wed 2 Dec 2026

describe("ThetaData provider", () => {
  it("parses NY wall time with DST", () => {
    expect(nyWallToMs(2026, 12, 2, 11, 0)).toBe(Date.UTC(2026, 11, 2, 16, 0)); // EST
    expect(nyWallToMs(2026, 7, 1, 9, 30)).toBe(Date.UTC(2026, 6, 1, 13, 30)); // EDT
    expect(thetaRowTime({ timestamp: "2026-12-02T10:59:30.5" })).toBe(Date.UTC(2026, 11, 2, 15, 59, 30, 500));
    expect(thetaRowTime({ date: 20261202, ms_of_day: 39_600_000 })).toBe(Date.UTC(2026, 11, 2, 16, 0));
  });

  it("normalizes contract fields", () => {
    expect(thetaRight("C")).toBe("call"); expect(thetaRight("put")).toBe("put"); expect(thetaRight("x")).toBeNull();
    expect(thetaExpiration(20261218)).toBe("2026-12-18"); expect(thetaExpiration("2026-12-18")).toBe("2026-12-18");
    expect(thetaStrike("17.5")).toBe(17.5); expect(thetaStrike(170000)).toBe(170);
  });

  it("flattens flat, wrapped, nested and CSV responses", () => {
    expect(flattenThetaResponse([{ a: 1 }])).toHaveLength(1);
    expect(flattenThetaResponse({ response: [{ a: 1 }, { a: 2 }] })).toHaveLength(2);
    expect(flattenThetaResponse([{ contract: { strike: 5, right: "C" }, data: [{ bid: 1 }, { bid: 2 }] }])[1]).toEqual({ strike: 5, right: "C", bid: 2 });
    expect(flattenThetaResponse("symbol,strike,right\nAAPL,200,C\nAAPL,205,P")).toEqual([{ symbol: "AAPL", strike: "200", right: "C" }, { symbol: "AAPL", strike: "205", right: "P" }]);
  });

  it("merges quote, OHLC and OI into chain rows without inventing data", () => {
    const quotes = [
      { symbol: "AAPL", expiration: "2026-12-18", strike: 300, right: "C", bid: 0.40, ask: 0.45, bid_size: 10, ask_size: 12, timestamp: "2026-12-02T10:59:50.000" },
      { symbol: "AAPL", expiration: "2026-12-18", strike: 250, right: "P", bid: 0.6, ask: 0.5, timestamp: "2026-12-02T10:59:50.000" }, // crossed
      { symbol: "AAPL", expiration: "2027-06-18", strike: 300, right: "C", bid: 5, ask: 5.2, timestamp: "2026-12-02T10:59:50.000" }, // beyond dteMax
    ];
    const ohlc = [
      { symbol: "AAPL", expiration: "2026-12-18", strike: 300, right: "C", open: 0.3, high: 0.5, low: 0.3, close: 0.44, volume: 5200, count: 310, timestamp: "2026-12-02T10:59:40.000" },
      { symbol: "AAPL", expiration: "2026-12-18", strike: 250, right: "P", close: 0.55, volume: 80, timestamp: "2026-12-01T15:59:00.000" }, // yesterday
    ];
    const oi = [{ symbol: "AAPL", expiration: "2026-12-18", strike: 300, right: "C", open_interest: 1800 }];
    const r = normalizeThetaChain({ underlying: "AAPL", quotes, ohlc, openInterest: oi }, { receivedAt: NOW, dteMin: 0, dteMax: 45, underlyingPrice: 280 });
    expect(r.rows).toHaveLength(2);
    const call = r.rows.find((x) => x.contract.right === "call")!;
    expect(call.contract.id).toBe("O:AAPL261218C00300000");
    expect(call.quote).toMatchObject({ bid: 0.4, ask: 0.45, bidSize: 10 });
    expect(call.dayVolume).toBe(5200);
    expect(call.openInterest).toBe(1800);
    expect(call.lastTrade).toMatchObject({ price: 0.44, size: 0 });
    expect(call.underlyingPrice).toBe(280);
    const put = r.rows.find((x) => x.contract.right === "put")!;
    expect(put.quote).toBeNull(); // crossed quote rejected
    expect(put.dayVolume).toBeNull(); // stale bar is not today's volume
    expect(put.lastTrade).toBeNull();
    expect(put.openInterest).toBeNull();
  });

  it("filters trade prints after `since`", () => {
    const rows = [
      { timestamp: "2026-12-02T10:58:00.000", price: 0.42, size: 50 },
      { timestamp: "2026-12-02T10:59:00.000", price: 0.45, size: 900 },
      { timestamp: "2026-12-02T10:59:30.000", price: 0, size: 5 },
    ];
    const t = normalizeThetaTrades(rows, "O:AAPL261218C00300000", Date.UTC(2026, 11, 2, 15, 58, 30));
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ price: 0.45, size: 900, source: "thetadata" });
  });
});

describe("ThetaData real v3 response shape", () => {
  it("parses the terminal's {response:[{contract,data}]} quote payload", () => {
    const body = JSON.stringify({ response: [
      { contract: { strike: 610.0, right: "PUT", expiration: "2027-12-17", symbol: "AAPL" }, data: [{ ask_size: 30, bid_size: 61, ask_exchange: 7, ask_condition: 50, bid_exchange: 31, ask: 260.5, bid: 257.3, bid_condition: 50, timestamp: "2026-12-02T15:59:59.652" }] },
      { contract: { strike: 205.0, right: "CALL", expiration: "2027-12-17", symbol: "AAPL" }, data: [{ ask_size: 282, bid_size: 287, ask: 159.5, bid: 156.45, timestamp: "2026-12-02T15:59:59.631" }] },
    ] });
    const rows = flattenThetaResponse(body);
    expect(rows).toHaveLength(2);
    const r = normalizeThetaChain({ underlying: "AAPL", quotes: rows, ohlc: [] }, { receivedAt: Date.UTC(2026, 11, 2, 21, 30), dteMin: 0, dteMax: 800 });
    const put = r.rows.find((x) => x.contract.right === "put")!;
    expect(put.contract.id).toBe("O:AAPL271217P00610000");
    expect(put.quote).toMatchObject({ bid: 257.3, ask: 260.5, bidSize: 61, askSize: 30 });
    expect(put.quote!.timestamp).toBe(Date.UTC(2026, 11, 2, 20, 59, 59, 652));
  });
});
