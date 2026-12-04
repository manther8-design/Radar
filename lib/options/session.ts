/**
 * US options trading sessions (New York time).
 * Since 19 Oct 2026 Cboe C1 trades select single-stock / ETF options in a
 * pre-market GTH session 07:30–09:25 and a curb session 16:00–16:15.
 * Which names trade there is data-driven: a symbol is "live" pre-market when
 * its chain shows today's quotes/volume.
 */
export type OptionsSession = "CLOSED" | "PRE" | "GAP" | "RTH" | "POST";

export function optionsSession(nyMinute: number, weekday = true): OptionsSession {
  if (!weekday) return "CLOSED";
  if (nyMinute >= 7 * 60 + 30 && nyMinute < 9 * 60 + 25) return "PRE";
  if (nyMinute >= 9 * 60 + 25 && nyMinute < 9 * 60 + 30) return "GAP";
  if (nyMinute >= 9 * 60 + 30 && nyMinute < 16 * 60) return "RTH";
  if (nyMinute >= 16 * 60 && nyMinute < 16 * 60 + 15) return "POST";
  return "CLOSED";
}

export const SESSION_LABEL: Record<OptionsSession, string> = {
  CLOSED: "السوق مغلق", PRE: "ما قبل الافتتاح (خيارات مختارة)", GAP: "توقف قبل الافتتاح", RTH: "الجلسة الرسمية", POST: "ما بعد الإغلاق",
};

/** Session start (NY minute) used for VWAP / ranges of the underlying tape. */
export function sessionStartMinute(s: OptionsSession): number {
  return s === "PRE" || s === "GAP" ? 7 * 60 + 30 : 9 * 60 + 30;
}

export function isWeekdayNy(ms: number): boolean {
  const d = new Date(ms).toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short" });
  return d !== "Sat" && d !== "Sun";
}
