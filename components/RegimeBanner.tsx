"use client";
/**
 * Market strip at the top of the options radar (v4.6 command-center look):
 *   1) Day-type card — trend down / up / chop from SPY·QQQ·IWM + breadth, with strength meter
 *   2) Index tiles — price, change and an intraday sparkline built from each refresh
 *   3) Breadth tile — share of the watchlist below VWAP
 *   4) Dealer-gamma (GEX) chips — flip, call wall, put wall
 * Same data and actions as before; only the presentation changed.
 */
import * as React from "react";
import { useOptionsHunterStore } from "@/lib/store/optionsHunterStore";
import type { GexLevels } from "@/lib/options/gex";
import type { DayType } from "@/lib/options/marketRegime";
import { Spark } from "@/components/radar/Visuals";

const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" });
const sgn = (x: number | null, d = 2) => (x === null ? "—" : `${x >= 0 ? "+" : ""}${x.toFixed(d)}%`);

/** Intraday price history per index, kept for the life of the page (survives tab switches). */
const HIST = new Map<string, { day: string; pts: number[] }>();
const MAX_PTS = 160;

function useIndexHistory(d: DayType | null) {
  const [, bump] = React.useState(0);
  React.useEffect(() => {
    if (!d) return;
    const day = new Date(d.at).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    for (const i of d.indices) {
      const h = HIST.get(i.symbol);
      const rec = h && h.day === day ? h : { day, pts: [] as number[] };
      if (rec.pts[rec.pts.length - 1] !== i.price) rec.pts.push(i.price);
      if (rec.pts.length > MAX_PTS) rec.pts.splice(0, rec.pts.length - MAX_PTS);
      HIST.set(i.symbol, rec);
    }
    bump((x) => x + 1);
  }, [d]);
  return (sym: string) => HIST.get(sym)?.pts ?? [];
}

export function RegimeBanner() {
  const d: DayType | null = useOptionsHunterStore((s) => s.dayType);
  const gex: Record<string, GexLevels> = useOptionsHunterStore((s) => s.gex);
  const gexStatus: string | null = useOptionsHunterStore((s) => s.gexStatus);
  const refreshGex = useOptionsHunterStore((s) => s.refreshGexNow);
  const running: boolean = useOptionsHunterStore((s) => s.running);
  const watchlist: string[] = useOptionsHunterStore((s) => s.watchlist);
  const setWatchlist = useOptionsHunterStore((s) => s.setWatchlist);
  const [open, setOpen] = React.useState(true);
  const hist = useIndexHistory(d);

  const kind = d?.kind ?? "UNKNOWN";
  const cls = kind === "TREND_DOWN" ? "rg-down" : kind === "TREND_UP" ? "rg-up" : kind === "CHOP" ? "rg-chop" : "rg-unknown";
  const icon = kind === "TREND_DOWN" ? "↘" : kind === "TREND_UP" ? "↗" : kind === "CHOP" ? "↔" : "…";
  const title = kind === "TREND_DOWN" ? "هبوط عام" : kind === "TREND_UP" ? "صعود عام" : kind === "CHOP" ? "متذبذب" : "لم يُحدد بعد";
  const action = kind === "TREND_DOWN" ? "الكول ممنوع · البوت أولوية" : kind === "TREND_UP" ? "البوت ممنوع · الكول أولوية" : kind === "CHOP" ? "الإشارات بشروطها العادية" : running ? "يُحسب أثناء الجلسة: من 7:30 ص نيويورك (3:30 عصراً بتوقيت الرياض)" : "شغّل الماسح ليبدأ الحساب";
  const gexList = Object.values(gex).sort((a, b) => (a.underlying === "SPY" ? -1 : b.underlying === "SPY" ? 1 : a.underlying === "QQQ" ? -1 : b.underlying === "QQQ" ? 1 : 0));
  const missing = ["SPY", "QQQ"].filter((x) => !watchlist.includes(x));
  const breadth = d?.breadthBelowVwap ?? null;

  return (
    <div className={`rg ${cls}`}>
      <div className="rg-strip">
        <div className="rg-day">
          <span className="rg-day-ic" aria-hidden>{icon}</span>
          <div className="rg-day-txt">
            <small>اتجاه السوق اليوم</small>
            <b>{title}{d && kind !== "UNKNOWN" ? <span className="num"> · {d.strength}</span> : null}</b>
            <em>{action}</em>
          </div>
          {d && kind !== "UNKNOWN" ? (
            <span className="rg-meter" title={`قوة الاتجاه ${d.strength}/100`}><i style={{ width: `${d.strength}%` }} /></span>
          ) : null}
          {d && kind !== "UNKNOWN" ? <small className="rg-at num">{hhmm(d.at)} NY</small> : null}
        </div>

        {(d?.indices ?? []).map((i) => (
          <div key={i.symbol} className="rg-tile" title={i.note}>
            <div className="rg-tile-top">
              <b>{i.symbol}</b>
              <span className={`num ${i.changePct !== null && i.changePct < 0 ? "co-put" : "co-call"}`}>{sgn(i.changePct)}</span>
            </div>
            <span className="num rg-px">{i.price.toFixed(2)}</span>
            <Spark data={hist(i.symbol)} width={140} height={30} />
            <small className="rg-note">{i.vwap !== null ? (i.price >= i.vwap ? "فوق VWAP" : "تحت VWAP") : i.note}</small>
          </div>
        ))}

        {breadth !== null ? (
          <div className="rg-tile rg-breadth">
            <div className="rg-tile-top"><b>اتساع السوق</b><small className="num">{d?.breadthCount ?? 0} سهم</small></div>
            <span className={`num rg-px ${breadth >= 0.6 ? "co-put" : breadth <= 0.4 ? "co-call" : ""}`}>{Math.round(breadth * 100)}%</span>
            <span className="rg-split" title="نسبة أسهم القائمة تحت VWAP"><i style={{ width: `${breadth * 100}%` }} /></span>
            <small className="rg-note">تحت VWAP</small>
          </div>
        ) : null}

        {!d ? <div className="rg-tile rg-wait"><small>المؤشرات تظهر هنا بعد أول دورة مسح أثناء الجلسة.</small></div> : null}
      </div>

      <div className="rg-gex">
        <button type="button" className="rg-toggle" onClick={() => setOpen((x) => !x)}>γ مستويات الجاما {open ? "▾" : "▸"}</button>
        {open ? (
          <>
            {gexList.length ? gexList.map((g) => (
              <span key={g.underlying} className={`rg-chip ${g.regime === "NEGATIVE" ? "rg-neg" : g.regime === "POSITIVE" ? "rg-pos" : ""}`} title="جاما سلبية = الحركات تتضخم · جاما إيجابية = الحركات تُكبح (مستويات تقريبية)">
                <b>{g.underlying}</b>
                <span className="rg-chip-reg">{g.regime === "NEGATIVE" ? "سلبية" : g.regime === "POSITIVE" ? "إيجابية" : "—"}</span>
                <span className="num">انقلاب <b>{g.flip ?? "—"}</b></span>
                <span className="num co-call">كول <b>{g.callWall ?? "—"}</b></span>
                <span className="num co-put">بوت <b>{g.putWall ?? "—"}</b></span>
                <small className="num">{hhmm(g.at)}</small>
              </span>
            )) : <small className="rg-muted">{gexStatus ?? "لم تُحسب بعد — تتحدث تلقائياً كل 10 دقائق أثناء الجلسة و30 دقيقة خارجها (تحتاج ThetaData + مفاتيح Alpaca)."}</small>}
            <button type="button" className="cor-btn cor-btn-ghost" onClick={() => void refreshGex()}>احسب الآن</button>
          </>
        ) : null}
        {(kind === "TREND_DOWN" || kind === "TREND_UP") && missing.length ? (
          <button type="button" className="cor-btn cor-btn-gold" onClick={() => setWatchlist([...missing, ...watchlist])}>أضف {missing.join(" و")} لاصطياد عقود المؤشر</button>
        ) : null}
      </div>
    </div>
  );
}
