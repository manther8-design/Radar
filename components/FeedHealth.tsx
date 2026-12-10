"use client";
/**
 * Live-feed health for the hero strip. A frozen price is worse than no price:
 * when the live (Alpaca) feed has not printed for a while during the session, or
 * the relay reports an error, say so plainly — with the reason when we have it.
 */
import * as React from "react";
import type { VenueConnection } from "@/lib/types/market";

/** Seconds without a print, during regular hours, before the feed counts as stalled. */
export const STALL_SEC = 90;

export function isRegularHoursNow(): boolean {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", weekday: "short", hour12: false }).formatToParts(new Date());
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  const wd = parts.find((p) => p.type === "weekday")?.value ?? "";
  const min = h * 60 + m;
  return wd !== "Sat" && wd !== "Sun" && min >= 570 && min < 960;
}

/** Plain-Arabic reason for common Alpaca relay errors. */
export function feedErrorHint(err: string | undefined): string | null {
  if (!err) return null;
  if (/405|symbol limit/i.test(err)) return "تجاوز حد الرموز في خطة Alpaca المجانية — حدّث للإصدار 4.17 الذي يوزع الرموز داخل الحد";
  if (/406|connection limit/i.test(err)) return "مفاتيح Alpaca مستخدمة في جهاز أو برنامج آخر (الخطة المجانية تسمح باتصال واحد فقط)";
  if (/401|402|auth/i.test(err)) return "مفاتيح Alpaca غير صحيحة أو منتهية";
  if (/not configured|503/i.test(err)) return "مفاتيح Alpaca غير مضبوطة في .env.local";
  return err;
}

export function useFeedStall(lastPrintAt: number | null | undefined, conn: VenueConnection | undefined, enabled: boolean) {
  const [now, setNow] = React.useState(0);
  React.useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(id);
  }, [enabled]);
  if (!enabled || now === 0) return { stalled: false, ageSec: 0, reason: null as string | null };
  const err = conn?.status === "error" ? feedErrorHint(conn.error) : null;
  const ageSec = lastPrintAt ? Math.max(0, Math.round((now - lastPrintAt) / 1000)) : Infinity;
  const stalled = !!err || (isRegularHoursNow() && ageSec > STALL_SEC);
  return { stalled, ageSec, reason: err };
}

export function FeedHealthChip({ stalled, ageSec, reason }: { stalled: boolean; ageSec: number; reason: string | null }) {
  if (!stalled) return null;
  const age = !Number.isFinite(ageSec) ? "لا توجد صفقات" : ageSec >= 3600 ? `منذ ${Math.floor(ageSec / 3600)} س` : ageSec >= 60 ? `منذ ${Math.floor(ageSec / 60)} د` : `منذ ${ageSec} ث`;
  return (
    <span className="feed-stall" dir="rtl" role="status" title={reason ?? "لم تصل صفقات من Alpaca أثناء الجلسة — السعر والفوتبرنت متوقفان. افتح /api/providers/status لمعرفة حالة الاتصال."}>
      ⚠ البث الحي متوقف · {age}{reason ? ` — ${reason}` : ""}
    </span>
  );
}
