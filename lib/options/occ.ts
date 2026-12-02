/**
 * OCC option symbology: ROOT + YYMMDD + C/P + strike×1000 (8 digits).
 * Accepts an optional "O:" vendor prefix and space-padded roots.
 */
import type { OptionContractRef, OptionRight } from "./types";

const OCC_RE = /^(?:O:)?([A-Z0-9.]{1,6})\s*(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;

export function parseOcc(symbol: string, multiplier = 100): OptionContractRef | null {
  const m = OCC_RE.exec(symbol.trim().toUpperCase());
  if (!m) return null;
  const [, root, yy, mm, dd, cp, strikeRaw] = m;
  const month = Number(mm), day = Number(dd);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const strike = Number(strikeRaw) / 1000;
  if (!(strike > 0)) return null;
  const expiration = `20${yy}-${mm}-${dd}`;
  const right: OptionRight = cp === "C" ? "call" : "put";
  return { id: formatOcc(root, expiration, right, strike), underlying: root, right, strike, expiration, multiplier };
}

export function formatOcc(underlying: string, expiration: string, right: OptionRight, strike: number): string {
  const [y, mo, d] = expiration.split("-");
  const strikeStr = String(Math.round(strike * 1000)).padStart(8, "0");
  return `O:${underlying.toUpperCase()}${y.slice(2)}${mo}${d}${right === "call" ? "C" : "P"}${strikeStr}`;
}

/** Calendar days to expiration measured to 16:00 America/New_York on expiration day. */
export function daysToExpiration(expiration: string, now: number): number {
  const [y, m, d] = expiration.split("-").map(Number);
  if (!y || !m || !d) return NaN;
  // 16:00 ET ≈ 20:00 or 21:00 UTC depending on DST; use 21:00 UTC (conservative, EST).
  const expiry = Date.UTC(y, m - 1, d, 21, 0, 0);
  return (expiry - now) / 86_400_000;
}

export function contractLabel(c: OptionContractRef): string {
  return `${c.underlying} ${c.expiration} ${c.strike} ${c.right === "call" ? "C" : "P"}`;
}
