/** Wilson score lower bound for a binomial win rate, conservative with small samples. */
export function wilsonLowerBound(wins: number, total: number, z = 1.96): number | null {
  if (!Number.isFinite(wins) || !Number.isFinite(total) || total <= 0 || wins < 0 || wins > total) return null;
  const p = wins / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = p + z2 / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);
  return Math.max(0, (center - margin) / denom);
}

/** Return a cautious confidence-aware weighting multiplier, with a neutral prior for small samples. */
export function confidenceAwareWeight(wins: number, losses: number): number {
  const decided = wins + losses;
  if (decided < 8) return 1;
  const lower = wilsonLowerBound(wins, decided);
  if (lower == null) return 1;
  if (lower >= 0.55) return 1.25;
  if (lower >= 0.45) return 1.10;
  if (lower < 0.25) return 0.65;
  if (lower < 0.35) return 0.80;
  return 1;
}
