import { computeGex, zeroGammaProfile, bsGamma, type GexInput } from "@/lib/options/gex";

// Synthetic chain: heavy puts below spot, calls above → a zero-gamma level between them.
function chain(spot: number): GexInput[] {
  const rows: GexInput[] = [];
  for (let k = Math.round(spot * 0.7); k <= spot * 1.3; k += 5) {
    const t = 20 / 365, iv = 0.45;
    rows.push({ strike: k, right: "put", openInterest: k < spot ? 9000 : 800, gamma: bsGamma(spot, k, t, iv), iv, t });
    rows.push({ strike: k, right: "call", openInterest: k > spot ? 7000 : 800, gamma: bsGamma(spot, k, t, iv), iv, t });
  }
  // Deep OTM noise that used to create a far "flip" (e.g. 69 for NVDA at 133).
  rows.push({ strike: 60, right: "put", openInterest: 250000, gamma: 0.0001, iv: 0.9, t: 30 / 365 });
  return rows;
}

describe("v4.11 zero gamma", () => {
  it("finds the flip near spot, never a far-away deep-OTM crossing", () => {
    const g = computeGex("NVDA", 133, chain(133), 0)!;
    expect(g.flip).not.toBeNull();
    expect(Math.abs(g.flip! - 133) / 133).toBeLessThanOrEqual(0.15);
  });
  it("returns null flip when GEX keeps one sign in the window", () => {
    const rows: GexInput[] = [];
    for (let k = 100; k <= 160; k += 5) rows.push({ strike: k, right: "call", openInterest: 5000, gamma: bsGamma(130, k, 0.05, 0.4), iv: 0.4, t: 0.05 });
    const p = zeroGammaProfile(130, rows)!;
    expect(p.flip).toBeNull();
    expect(p.netAtSpot).toBeGreaterThan(0);
  });
  it("gamma is positive and peaks at the money", () => {
    expect(bsGamma(100, 100, 0.1, 0.3)).toBeGreaterThan(bsGamma(100, 130, 0.1, 0.3));
  });
});
