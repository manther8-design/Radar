import { saneQuote, exitLooksBroken, updatePaperTrade, openPaperTrade, type PaperTrade } from "@/lib/options/paperSim";

const base = (): PaperTrade => ({
  id: "x", contractId: "O:AMD270108P00230000", label: "AMD 230P", entryAt: 0, entryDate: "2026-12-07",
  entry: 0.64, stop: 0.32, target: 1.28, expiration: "2027-01-08", status: "OPEN", exitAt: null, exit: null,
  maxBid: 0.64, lastBid: 0.64, lastAt: 0, features: {} as PaperTrade["features"],
});

describe("v4.10 paper simulator quote guard", () => {
  it("rejects zero bids and absurd spreads (07:30 pre-market garbage)", () => {
    expect(saneQuote(0, 2.35, 7 * 60 + 36)).toBe(false);
    expect(saneQuote(0.1, 2.425, 7 * 60 + 36)).toBe(false);
    expect(saneQuote(0.41, 0.45, 7 * 60 + 33)).toBe(true);
    expect(saneQuote(0.3, 0.5, 10 * 60)).toBe(false); // 80% spread even in RTH
    expect(saneQuote(0.9, 1.0, 10 * 60)).toBe(true);
  });
  it("does not stop out on a broken quote", () => {
    const t = updatePaperTrade(base(), 0, 1_000, "2026-12-08", 7 * 60 + 36, 2.35);
    expect(t.status).toBe("OPEN");
    expect(t.lastBid).toBe(0.64);
  });
  it("still stops on a real, tradable quote", () => {
    const t = updatePaperTrade(base(), 0.3, 1_000, "2026-12-08", 11 * 60, 0.32);
    expect(t.status).toBe("LOSS");
  });
  it("flags exits taken on broken quotes for repair", () => {
    expect(exitLooksBroken({ ...base(), status: "LOSS", exit: 0, lastMid: 2.35 })).toBe(true);
    expect(exitLooksBroken({ ...base(), status: "LOSS", exit: 0.3, lastMid: 1.5 })).toBe(true);
    expect(exitLooksBroken({ ...base(), status: "LOSS", exit: 0.41, lastMid: 0.45 })).toBe(false);
    expect(exitLooksBroken({ ...base(), status: "WIN", exit: 1.28, lastMid: 1.3 })).toBe(false);
  });
  it("keeps openPaperTrade export intact", () => { expect(typeof openPaperTrade).toBe("function"); });
});
