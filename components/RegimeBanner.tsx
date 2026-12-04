"use client";
/**
 * Always-visible market panel at the top of the options radar:
 *   1) Market direction today (trend down / up / chop) from SPY·QQQ·IWM + breadth
 *   2) Dealer-gamma (GEX) levels for SPY / QQQ / stocks: flip, call wall, put wall
 * Shows when each part becomes available instead of hiding.
 */
import * as React from "react";
import { useOptionsHunterStore } from "@/lib/store/optionsHunterStore";
import type { GexLevels } from "@/lib/options/gex";
import type { DayType } from "@/lib/options/marketRegime";

const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" });

export function RegimeBanner() {
  const d: DayType | null = useOptionsHunterStore((s) => s.dayType);
  const gex: Record<string, GexLevels> = useOptionsHunterStore((s) => s.gex);
  const gexStatus: string | null = useOptionsHunterStore((s) => s.gexStatus);
  const refreshGex = useOptionsHunterStore((s) => s.refreshGexNow);
  const running: boolean = useOptionsHunterStore((s) => s.running);
  const watchlist: string[] = useOptionsHunterStore((s) => s.watchlist);
  const setWatchlist = useOptionsHunterStore((s) => s.setWatchlist);
  const [open, setOpen] = React.useState(true);

  const kind = d?.kind ?? "UNKNOWN";
  const cls = kind === "TREND_DOWN" ? "rg-down" : kind === "TREND_UP" ? "rg-up" : "rg-chop";
  const title = kind === "TREND_DOWN" ? "📉 هبوط عام" : kind === "TREND_UP" ? "📈 صعود عام" : kind === "CHOP" ? "↔️ متذبذب" : "⏳ لم يُحدد بعد";
  const action = kind === "TREND_DOWN" ? "الكول ممنوع · البوت أولوية" : kind === "TREND_UP" ? "البوت ممنوع · الكول أولوية" : kind === "CHOP" ? "الإشارات بشروطها العادية" : running ? "يُحسب أثناء الجلسة: من 7:30 ص نيويورك (3:30 عصراً بتوقيت الرياض)" : "شغّل الماسح (زر تشغيل) ليبدأ الحساب";
  const gexList = Object.values(gex).sort((a, b) => (a.underlying === "SPY" ? -1 : b.underlying === "SPY" ? 1 : a.underlying === "QQQ" ? -1 : b.underlying === "QQQ" ? 1 : 0));
  const missing = ["SPY", "QQQ"].filter((x) => !watchlist.includes(x));

  return (
    <div className={`rg ${cls}`}>
      <div className="rg-head">
        <b>اتجاه السوق العام: {title}</b>
        {d && kind !== "UNKNOWN" ? <span>قوة {d.strength}/100 · {hhmm(d.at)} NY</span> : null}
        <small>{action}</small>
        <button type="button" className="rg-toggle" onClick={() => setOpen((x) => !x)}>{open ? "إخفاء التفاصيل" : "التفاصيل"}</button>
      </div>
      {open ? (
        <>
          {d && d.indices.length ? (
            <div className="rg-idx">
              {d.indices.map((i) => <span key={i.symbol}><b>{i.symbol}</b> {i.price.toFixed(2)} <small>{i.note}</small></span>)}
              {d.breadthBelowVwap !== null ? <span>أسهم القائمة تحت VWAP <b>{Math.round(d.breadthBelowVwap * 100)}%</b> <small>({d.breadthCount})</small></span> : null}
            </div>
          ) : null}
          <div className="rg-gex">
            <b>مستويات الجاما (GEX):</b>
            {gexList.length ? gexList.map((g) => (
              <span key={g.underlying} className={g.regime === "NEGATIVE" ? "rg-neg" : g.regime === "POSITIVE" ? "rg-pos" : ""} title="جاما سلبية = الحركات تتضخم · جاما إيجابية = الحركات تُكبح (مستويات تقريبية)">
                <b>{g.underlying}</b> {g.spot.toFixed(2)} · {g.regime === "NEGATIVE" ? "جاما سلبية" : g.regime === "POSITIVE" ? "جاما إيجابية" : "—"}
                <small> · انقلاب <b>{g.flip ?? "—"}</b> · جدار كول <b>{g.callWall ?? "—"}</b> · جدار بوت <b>{g.putWall ?? "—"}</b> · {hhmm(g.at)}</small>
              </span>
            )) : <small>{gexStatus ?? "لم تُحسب بعد — تتحدث تلقائياً كل 10 دقائق أثناء الجلسة و30 دقيقة خارجها (تحتاج ThetaData + مفاتيح Alpaca)."}</small>}
            <button type="button" className="cor-btn" onClick={() => void refreshGex()}>احسب الآن</button>
          </div>
          {(kind === "TREND_DOWN" || kind === "TREND_UP") && missing.length ? (
            <button type="button" className="cor-btn" onClick={() => setWatchlist([...missing, ...watchlist])}>أضف {missing.join(" و")} لاصطياد عقود المؤشر</button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
