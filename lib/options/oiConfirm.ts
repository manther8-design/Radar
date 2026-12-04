/**
 * Next-day open-interest confirmation: the strongest public evidence that
 * unusual volume OPENED new positions (vs closing old ones).
 *   openedShare = (OI next day − OI on the day) / volume on the day
 * ≥ 0.5 → opening confirmed · 0.15–0.5 → partly · < 0.15 → mostly closing/day-trading.
 */
export type OiVerdict = "OPENED" | "PARTIAL" | "CLOSED" | "PENDING";

export interface OiWatch {
  contractId: string;
  underlying: string;
  label: string;
  date: string;
  oiBefore: number;
  volume: number;
  oiAfter: number | null;
  checkedDate: string | null;
  verdict: OiVerdict;
  openedShare: number | null;
}

export function newOiWatch(x: { contractId: string; underlying: string; label: string; date: string; oi: number; volume: number }): OiWatch {
  return { contractId: x.contractId, underlying: x.underlying, label: x.label, date: x.date, oiBefore: x.oi, volume: x.volume, oiAfter: null, checkedDate: null, verdict: "PENDING", openedShare: null };
}

export function confirmOi(w: OiWatch, oiNow: number, today: string): OiWatch {
  if (w.verdict !== "PENDING" || today <= w.date || !(w.volume > 0)) return w;
  const share = (oiNow - w.oiBefore) / w.volume;
  const verdict: OiVerdict = share >= 0.5 ? "OPENED" : share >= 0.15 ? "PARTIAL" : "CLOSED";
  return { ...w, oiAfter: oiNow, checkedDate: today, verdict, openedShare: share };
}

export const OI_VERDICT_AR: Record<OiVerdict, string> = {
  OPENED: "✅ فتح مراكز جديدة (مؤكد)", PARTIAL: "◐ فتح جزئي", CLOSED: "✗ غالباً إغلاق/مضاربة يومية", PENDING: "⏳ بانتظار OI الغد",
};
