/**
 * Scheduled macro catalysts (Eastern Time). Sources: Federal Reserve FOMC
 * calendar (revised 12 Nov 2026) and BLS CPI release schedule. Decision /
 * release times: FOMC 14:00 ET on the second meeting day; CPI 08:30 ET.
 * Earnings come per symbol from the earnings API.
 */
export interface MacroEvent { date: string; minute: number; kind: "FOMC" | "CPI"; label: string }

const FOMC_DECISIONS = ["2026-12-09", "2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09", "2027-07-28", "2027-09-15", "2027-11-17"];
const CPI_RELEASES = ["2026-12-10", "2027-01-13", "2027-02-11", "2027-03-10", "2027-04-13", "2027-05-12", "2027-06-10", "2027-07-14", "2027-08-11", "2027-09-14", "2027-10-14", "2027-11-10", "2027-12-10"];

export const MACRO_EVENTS: MacroEvent[] = [
  ...FOMC_DECISIONS.map((date) => ({ date, minute: 14 * 60, kind: "FOMC" as const, label: "قرار الفائدة (FOMC) 2:00 م ET" })),
  ...CPI_RELEASES.map((date) => ({ date, minute: 8 * 60 + 30, kind: "CPI" as const, label: "بيانات التضخم CPI 8:30 ص ET" })),
].sort((a, b) => (a.date + a.minute).localeCompare(b.date + b.minute));

/** Block new entries around a scheduled release: 15 min before → 20 min after. */
export function eventBlockAt(date: string, nyMinute: number): string | null {
  for (const e of MACRO_EVENTS) {
    if (e.date !== date) continue;
    if (nyMinute >= e.minute - 15 && nyMinute < e.minute + 20) return `${e.label} — لا دخول قبل/بعد الإعلان مباشرة`;
  }
  return null;
}

export function upcomingEvents(fromDate: string, days = 10): MacroEvent[] {
  const end = new Date(`${fromDate}T12:00:00Z`);
  end.setUTCDate(end.getUTCDate() + days);
  const endS = end.toISOString().slice(0, 10);
  return MACRO_EVENTS.filter((e) => e.date >= fromDate && e.date <= endS);
}
