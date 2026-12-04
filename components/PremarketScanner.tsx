"use client";
/**
 * Pre-market scanner (04:00–09:30 ET): gaps, pre-market volume pace, earnings
 * today, yesterday's confirmed new option positions, names whose options
 * already trade (Cboe GTH 07:30–09:25 ET) + this week's macro catalysts.
 */
import * as React from "react";
import { useOptionsHunterStore } from "@/lib/store/optionsHunterStore";
import { upcomingEvents } from "@/lib/options/catalysts";
import { SESSION_LABEL, type OptionsSession } from "@/lib/options/session";

const nyDate = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" });

export function PremarketScanner() {
  const pm = useOptionsHunterStore((s) => s.premarket);
  const scan = useOptionsHunterStore((s) => s.scanPremarket);
  const setWatchlist = useOptionsHunterStore((s) => s.setWatchlist);
  const session: OptionsSession = useOptionsHunterStore((s) => s.session);
  const [busy, setBusy] = React.useState(false);
  const [today, setToday] = React.useState("");
  React.useEffect(() => { setToday(nyDate(Date.now())); }, []);
  const events = today ? upcomingEvents(today, 7) : [];
  const run = async () => { setBusy(true); try { await scan(); } finally { setBusy(false); } };
  const picks = pm?.picks ?? [];

  return (
    <div className="pm">
      <div className="t10-top">
        <div>
          <b>🌅 ماسح ما قبل الافتتاح</b> <span className="t10-date">{pm && session === "CLOSED" && (() => { const m = Number(new Date(pm.at).toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" }).replace(":", ".")); return m >= 4 && m < 9.3; })() ? "ما قبل الافتتاح للأسهم (الخيارات من 7:30 NY)" : SESSION_LABEL[session]}{pm ? ` · آخر مسح ${hhmm(pm.at)} NY` : ""}</span>
          <p className="t10-help">يعمل تلقائياً كل 5 دقائق من 4:00 حتى 9:30 صباحاً بتوقيت نيويورك (12:00 ظهراً – 5:30 م بتوقيت الرياض شتاءً)، ويرسل ملخصاً على تيليجرام الساعة 9:00 NY. خيارات بعض الأسهم الكبرى (NVDA، TSLA، AAPL…) تتداول من 7:30 صباحاً NY (3:30 عصراً بتوقيت الرياض).</p>
        </div>
        <div className="t10-actions">
          <button type="button" className="cor-btn" disabled={busy} onClick={run}>{busy ? "يمسح…" : "مسح الآن"}</button>
          {picks.length ? <button type="button" className="cor-btn" onClick={() => setWatchlist(picks.slice(0, 15).map((p) => p.symbol))}>اعتمد أفضل 15 كقائمة مراقبة</button> : null}
        </div>
      </div>
      {events.length ? (
        <div className="pm-events">
          <b>محفزات الأسبوع:</b>
          {events.map((e) => <span key={e.date + e.kind} className={e.date === today ? "is-today" : ""}>{e.date === today ? "اليوم" : e.date.slice(5)} · {e.label}</span>)}
        </div>
      ) : null}
      {picks.length ? (
        <table className="pm-table">
          <thead><tr><th>#</th><th>السهم</th><th>الدرجة</th><th>إغلاق أمس</th><th>ما قبل الافتتاح</th><th>الفجوة</th><th>الحجم</th><th>مقارنة بأمس</th><th>الأسباب</th><th></th></tr></thead>
          <tbody>
            {picks.slice(0, 30).map((p, i) => (
              <tr key={p.symbol}>
                <td>{i + 1}</td><td><b>{p.symbol}</b></td><td>{p.score}</td>
                <td>{p.prevClose !== null ? p.prevClose.toFixed(2) : "—"}</td>
                <td title={p.priceAt ? `آخر صفقة ${hhmm(p.priceAt)} NY` : undefined}>{p.price !== null ? p.price.toFixed(2) : "—"}{p.priceAt ? <small> {hhmm(p.priceAt)}</small> : null}</td>
                <td className={p.direction === "UP" ? "co-call" : p.direction === "DOWN" ? "co-put" : ""}>{p.gapPct === null ? "—" : `${p.gapPct >= 0 ? "+" : ""}${p.gapPct.toFixed(2)}%`}</td>
                <td>{p.premarketVolume > 0 ? p.premarketVolume.toLocaleString("en-US") : "—"}</td>
                <td>{p.relVol === null ? "—" : `×${p.relVol.toFixed(1)}`}</td>
                <td className="pm-reasons">{p.reasons.join(" · ")}</td>
                <td>{p.direction === "UP" ? "كول؟" : p.direction === "DOWN" ? "بوت؟" : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <div className="t10-empty">لا توجد نتائج بعد — اضغط «مسح الآن» أو انتظر المسح التلقائي قبل الافتتاح.</div>}
      <p className="t10-disc">الفجوة = آخر سعر قبل الافتتاح مقارنة بإغلاق أمس الرسمي (4:00 م). «مقارنة بأمس» = حجم اليوم قبل الافتتاح ÷ حجم أمس قبل الافتتاح في نفس الفترة. «—» = لا تداول قبل الافتتاح بعد أو مصدر الحجم لا يوفره. تحليل فقط — ليس توصية.</p>
    </div>
  );
}
