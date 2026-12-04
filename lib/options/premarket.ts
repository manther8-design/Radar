/**
 * Pre-market scanner: ranks stocks for today's session before the open.
 * Inputs per symbol: gap vs previous close, pre-market volume vs the
 * previous session's first-hour pace, earnings today, yesterday's confirmed
 * new option positions (next-day OI), and whether its options already trade
 * pre-market (Cboe GTH 07:30–09:25 ET).
 */
export const PREMARKET_UNIVERSE = [
  "SPY", "QQQ", "IWM", "NVDA", "TSLA", "AAPL", "AMD", "AMZN", "META", "MSFT", "GOOGL", "AVGO", "PLTR", "NFLX", "COIN", "MSTR",
  "SMCI", "ARM", "MU", "INTC", "SOFI", "HOOD", "UBER", "BABA", "SNOW", "CRWD", "SHOP", "PYPL", "BA", "DIS", "RIVN", "MARA",
];

export interface PremarketInput {
  symbol: string;
  prevClose: number | null;
  price: number | null;
  premarketVolume: number;
  /** Average volume of the previous session's first 30 minutes (pace reference). */
  refVolume: number | null;
  earningsToday: boolean;
  oiOpened: number;
  optionsLivePre: boolean;
}

export interface PremarketPick { symbol: string; score: number; gapPct: number | null; relVol: number | null; direction: "UP" | "DOWN" | "FLAT"; reasons: string[] }

export function scorePremarket(x: PremarketInput): PremarketPick {
  const gap = x.prevClose && x.price ? ((x.price - x.prevClose) / x.prevClose) * 100 : null;
  const relVol = x.refVolume && x.refVolume > 0 ? x.premarketVolume / x.refVolume : null;
  const reasons: string[] = [];
  let score = 0;
  if (gap !== null) {
    const g = Math.abs(gap);
    score += Math.min(40, g * 10);
    if (g >= 1) reasons.push(`فجوة ${gap >= 0 ? "+" : ""}${gap.toFixed(2)}%`);
  }
  if (relVol !== null) {
    score += Math.min(25, relVol * 8);
    if (relVol >= 1) reasons.push(`حجم ما قبل الافتتاح ×${relVol.toFixed(1)}`);
  }
  if (x.earningsToday) { score += 15; reasons.push("أرباح اليوم"); }
  if (x.oiOpened > 0) { score += Math.min(15, 5 * x.oiOpened); reasons.push(`${x.oiOpened} عقد فُتحت مراكزه أمس (OI)`); }
  if (x.optionsLivePre) { score += 5; reasons.push("خياراته تتداول الآن"); }
  return { symbol: x.symbol, score: Math.round(Math.min(100, score)), gapPct: gap, relVol, direction: gap === null || Math.abs(gap) < 0.3 ? "FLAT" : gap > 0 ? "UP" : "DOWN", reasons };
}

export function rankPremarket(inputs: PremarketInput[]): PremarketPick[] {
  return inputs.map(scorePremarket).filter((p) => p.score > 0).sort((a, b) => b.score - a.score);
}
