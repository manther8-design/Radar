"use client";
/**
 * Honest scorecard: every GO signal is paper-traded (fill at ask, exit at bid,
 * stop / target / time). Stats by hour, symbol, conviction, day type, session;
 * what the learner changed; next-day OI confirmations.
 */
import * as React from "react";
import { useLearnStore } from "@/lib/store/learnStore";
import { paperStats, returnPct, livePnl, type BucketStat } from "@/lib/options/paperSim";
import { MIN_TOTAL, FEATURE_AR, type LearnedModel } from "@/lib/options/learning";
import type { PaperTrade } from "@/lib/options/paperSim";
import type { OiWatch } from "@/lib/options/oiConfirm";
import { OI_VERDICT_AR } from "@/lib/options/oiConfirm";

const pct = (x: number, d = 0) => `${x >= 0 ? "+" : ""}${x.toFixed(d)}%`;
const hhmm = (ms: number) => new Date(ms).toLocaleString("en-GB", { timeZone: "America/New_York", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

function Table({ title, rows, fmtKey }: { title: string; rows: BucketStat[]; fmtKey?: (k: string) => string }) {
  if (!rows.length) return null;
  return (
    <div className="pp-tbl">
      <h4>{title}</h4>
      <table>
        <thead><tr><th>الفئة</th><th>صفقات</th><th>نجاح</th><th>متوسط العائد</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td>{fmtKey ? fmtKey(r.key) : r.key}</td><td>{r.n}</td>
              <td className={r.winRate >= 0.5 ? "co-call" : "co-put"}>{Math.round(r.winRate * 100)}%</td>
              <td className={r.avgReturn >= 0 ? "co-call" : "co-put"}>{pct(r.avgReturn)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PaperPerformance() {
  const trades: PaperTrade[] = useLearnStore((s) => s.trades);
  const model: LearnedModel = useLearnStore((s) => s.model);
  const oiWatch: OiWatch[] = useLearnStore((s) => s.oiWatch);
  const reset = useLearnStore((s) => s.resetTrades);
  const st = React.useMemo(() => paperStats(trades), [trades]);
  const open = trades.filter((t) => t.status === "OPEN");
  const recent = trades.filter((t) => t.status !== "OPEN").slice(0, 30);
  const oiDone = oiWatch.filter((w) => w.verdict !== "PENDING").slice(0, 30);
  const oiShare = oiDone.length ? oiDone.filter((w) => w.verdict === "OPENED").length / oiDone.length : null;
  const dayAr = (k: string) => (k === "TREND_DOWN" ? "هبوط عام" : k === "TREND_UP" ? "صعود عام" : k === "CHOP" ? "متذبذب" : "غير معروف");

  return (
    <div className="pp">
      <div className="pp-kpis">
        <div><small>صفقات مغلقة</small><b>{st.closed}</b></div>
        <div><small>مفتوحة الآن</small><b>{st.open}</b></div>
        <div><small>نسبة النجاح</small><b className={st.winRate >= 0.5 ? "co-call" : "co-put"}>{st.closed ? Math.round(st.winRate * 100) + "%" : "—"}</b></div>
        <div><small>متوسط العائد للصفقة</small><b className={st.avgReturn >= 0 ? "co-call" : "co-put"}>{st.closed ? pct(st.avgReturn, 1) : "—"}</b></div>
        <div><small>معامل الربح</small><b>{st.profitFactor !== null ? st.profitFactor.toFixed(2) : "—"}</b></div>
        <div><small>تأكيد OI (فتح مراكز)</small><b>{oiShare !== null ? Math.round(oiShare * 100) + "%" : "—"}</b></div>
      </div>
      {st.closed > 0 && st.closed < 30 ? <div className="t10-note">⚠ العينة صغيرة ({st.closed} صفقة مغلقة) — نسبة نجاح {Math.round(st.winRate * 100)}% الآن قد تكون حظاً. الأرقام تصبح ذات معنى بعد 30 صفقة على الأقل، ويُفضّل 100.</div> : null}
      <p className="pp-help">
        كل إشارة «ادخل» تُشترى افتراضياً بسعر الطلب وتُباع بسعر العرض عند الوقف أو الهدف أو بعد 3 أيام تداول / قبل الانتهاء بيوم.
        {model.ready ? " التعلّم مفعّل: الأوزان تتعدل تلقائياً حسب النتائج (حتى ±10 نقاط)." : ` التعلّم يبدأ بعد ${MIN_TOTAL} صفقة مغلقة (الآن ${model.total}).`}
      </p>

      {model.ready ? (
        <div className="pp-learn">
          <h4>ماذا تعلّم الرادار</h4>
          <ul>
            {Object.entries(model.lifts).flatMap(([f, m]: [string, Record<string, { lift: number; n: number }>]) => Object.entries(m).filter(([, v]) => Math.abs(v.lift) >= 0.05).map(([k, v]) => (
              <li key={f + k} className={v.lift > 0 ? "co-call" : "co-put"}>{FEATURE_AR[f] ?? f} «{f === "dayType" ? dayAr(k) : k}»: {v.lift > 0 ? "+" : ""}{Math.round(v.lift * 100)} نقطة نجاح ({v.n} صفقة)</li>
            )))}
          </ul>
          <h4>معايرة القوة (نسبة النجاح الفعلية)</h4>
          <div className="pp-cal">{(Object.entries(model.calibration) as Array<[string, { n: number; winRate: number }]>).sort((a, b) => b[0].localeCompare(a[0])).map(([b, c]) => <span key={b}>قوة {b}: <b>{Math.round(c.winRate * 100)}%</b> <small>({c.n})</small></span>)}</div>
        </div>
      ) : null}

      <div className="pp-grid">
        <Table title="حسب الساعة (نيويورك)" rows={st.byHour} fmtKey={(k) => `${k}:00`} />
        <Table title="حسب قوة الفرصة" rows={st.byConviction} />
        <Table title="حسب نوع اليوم" rows={st.byDayType} fmtKey={dayAr} />
        <Table title="حسب الجلسة" rows={st.bySession} fmtKey={(k) => (k === "PRE" ? "ما قبل الافتتاح" : k === "RTH" ? "الرسمية" : k)} />
        <Table title="حسب الاتجاه" rows={st.byRight} fmtKey={(k) => (k === "call" ? "كول" : "بوت")} />
        <Table title="حسب السهم" rows={st.bySymbol.slice(0, 12)} />
      </div>

      {open.length ? (
        <div className="pp-list"><h4>صفقات مفتوحة ({open.length})</h4>
          {open.map((t) => { const pl = livePnl(t); return <div key={t.id}><b>{t.label}</b> دخول {t.entry} · الآن {t.lastBid ?? "—"} {pl ? <b className={pl.pct >= 0 ? "co-call" : "co-put"}>{pl.pct >= 0 ? "+" : ""}{pl.pct.toFixed(0)}% ({pl.dollars >= 0 ? "+" : ""}{pl.dollars}$)</b> : null} · وقف {t.stop} · هدف {t.target} <small>{hhmm(t.entryAt)}</small></div>; })}
        </div>
      ) : null}
      {recent.length ? (
        <div className="pp-list"><h4>آخر الصفقات المغلقة</h4>
          {recent.map((t) => { const r = returnPct(t) ?? 0; return <div key={t.id}><b>{t.label}</b> {t.entry} → {t.exit} <span className={r >= 0 ? "co-call" : "co-put"}>{pct(r)}</span> <small>{t.status === "WIN" ? "هدف" : t.status === "LOSS" ? "وقف" : "وقت"} · أعلى {t.maxBid} · {hhmm(t.entryAt)}</small></div>; })}
        </div>
      ) : null}
      {oiDone.length ? (
        <div className="pp-list"><h4>تأكيد اليوم التالي (OI)</h4>
          {oiDone.map((w) => <div key={w.contractId + w.date}><b>{w.label}</b> {OI_VERDICT_AR[w.verdict]} <small>OI {w.oiBefore} → {w.oiAfter} من حجم {w.volume} ({w.openedShare !== null ? Math.round(w.openedShare * 100) + "%" : "—"}) · {w.date}</small></div>)}
        </div>
      ) : null}
      {!trades.length ? <div className="t10-empty">لا توجد صفقات محاكاة بعد — تبدأ مع أول إشارة «ادخل» في الجلسة.</div> : null}
      {trades.length ? <button type="button" className="cor-btn" onClick={() => { if (confirm("مسح كل صفقات المحاكاة والتعلّم؟")) reset(); }}>مسح سجل المحاكاة</button> : null}
    </div>
  );
}
