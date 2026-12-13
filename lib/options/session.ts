/**
 * US options trading sessions (New York time).
 * Since 19 Oct 2026 Cboe C1 trades select single-stock / ETF options in a
 * pre-market GTH session 07:30–09:25 and a curb session 16:00–16:15.
 * Which names trade there is data-driven: a symbol is "live" pre-market when
 * its chain shows today's quotes/volume.
 */
export type OptionsSession = "CLOSED" | "PRE" | "GAP" | "RTH" | "POST";

/**
 * NYSE / Cboe full-day closures (observed dates) and 13:00 ET early closes. Keep extending yearly
 * (source: NYSE holiday calendar). A closed day is not a trading day: no session, no time exits,
 * and it does not count toward a paper trade's "held N trading days".
 */
export const US_MARKET_HOLIDAYS = new Set<string>([
  "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18",
  "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);
export const US_EARLY_CLOSES = new Map<string, number>([
  ["2026-12-24", 13 * 60],
  ["2027-11-26", 13 * 60],
]);

/** NY calendar date (YYYY-MM-DD) of a timestamp. */
export function nyDateOf(ms: number): string {
  return new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

/** Regular-session close (NY minute) on a date: 16:00, or 13:00 on early-close days. */
export function closeMinuteOn(nyDate: string): number {
  return US_EARLY_CLOSES.get(nyDate) ?? 16 * 60;
}

export function optionsSession(nyMinute: number, weekday = true, closeMinute = 16 * 60): OptionsSession {
  if (!weekday) return "CLOSED";
  if (nyMinute >= 7 * 60 + 30 && nyMinute < 9 * 60 + 25) return "PRE";
  if (nyMinute >= 9 * 60 + 25 && nyMinute < 9 * 60 + 30) return "GAP";
  if (nyMinute >= 9 * 60 + 30 && nyMinute < closeMinute) return "RTH";
  if (nyMinute >= closeMinute && nyMinute < closeMinute + 15) return "POST";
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

/** Weekday and not a market holiday (v4.20). */
export function isTradingDayNy(ms: number): boolean {
  return isWeekdayNy(ms) && !US_MARKET_HOLIDAYS.has(nyDateOf(ms));
}
