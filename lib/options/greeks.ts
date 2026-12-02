/**
 * Black-Scholes IV + greeks computed locally (used when the provider plan has
 * no greeks). European approximation: fine for short-dated OTM equity options;
 * early-exercise premium is negligible there. Inputs that can't be solved
 * return null — never a guessed number.
 */
import type { OptionRight } from "./types";

export const RISK_FREE_RATE = 0.04;

const SQRT2PI = Math.sqrt(2 * Math.PI);
const pdf = (x: number) => Math.exp(-0.5 * x * x) / SQRT2PI;
/** Abramowitz-Stegun normal CDF (|error| < 7.5e-8). */
export function cdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

export function bsPrice(right: OptionRight, S: number, K: number, T: number, sigma: number, r = RISK_FREE_RATE): number {
  if (T <= 0 || sigma <= 0) return Math.max(0, right === "call" ? S - K : K - S);
  const sq = sigma * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / sq;
  const d2 = d1 - sq;
  return right === "call" ? S * cdf(d1) - K * Math.exp(-r * T) * cdf(d2) : K * Math.exp(-r * T) * cdf(-d2) - S * cdf(-d1);
}

/** Implied volatility by bisection; null when the price is outside model bounds. */
export function impliedVol(right: OptionRight, price: number, S: number, K: number, T: number, r = RISK_FREE_RATE): number | null {
  if (!(price > 0 && S > 0 && K > 0 && T > 0)) return null;
  const intrinsic = Math.max(0, right === "call" ? S - K * Math.exp(-r * T) : K * Math.exp(-r * T) - S);
  if (price <= intrinsic + 1e-6) return null;
  let lo = 0.01, hi = 5;
  if (bsPrice(right, S, K, T, hi, r) < price) return null;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (bsPrice(right, S, K, T, mid, r) > price) hi = mid; else lo = mid;
    if (hi - lo < 1e-5) break;
  }
  return (lo + hi) / 2;
}

export interface CalcGreeks { iv: number; delta: number; gamma: number; theta: number; vega: number }

/** theta per calendar day (premium units), vega per 1 vol point. */
export function computeGreeks(right: OptionRight, price: number, S: number, K: number, T: number, r = RISK_FREE_RATE): CalcGreeks | null {
  const iv = impliedVol(right, price, S, K, T, r);
  if (iv === null) return null;
  const sq = iv * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + 0.5 * iv * iv) * T) / sq;
  const d2 = d1 - sq;
  const delta = right === "call" ? cdf(d1) : cdf(d1) - 1;
  const gamma = pdf(d1) / (S * sq);
  const thetaYear = right === "call"
    ? -(S * pdf(d1) * iv) / (2 * Math.sqrt(T)) - r * K * Math.exp(-r * T) * cdf(d2)
    : -(S * pdf(d1) * iv) / (2 * Math.sqrt(T)) + r * K * Math.exp(-r * T) * cdf(-d2);
  const vega = S * pdf(d1) * Math.sqrt(T) / 100;
  return { iv, delta, gamma, theta: thetaYear / 365, vega };
}

/** One-standard-deviation expected move (fraction of S) over `days`. */
export function expectedMovePct(iv: number, days: number): number {
  return iv * Math.sqrt(Math.max(days, 0) / 365);
}
