"use client";
/** Whole-market day type banner (trend down / up / chop) with the index reads. */
import * as React from "react";
import { useOptionsHunterStore } from "@/lib/store/optionsHunterStore";

export function RegimeBanner() {
  const d = useOptionsHunterStore((s) => s.dayType);
  const watchlist = useOptionsHunterStore((s) => s.watchlist);
  const setWatchlist = useOptionsHunterStore((s) => s.setWatchlist);
  if (!d || d.kind === "UNKNOWN") return null;
  const missing = ["SPY", "QQQ"].filter((x) => !watchlist.includes(x));
  const cls = d.kind === "TREND_DOWN" ? "rg-down" : d.kind === "TREND_UP" ? "rg-up" : "rg-chop";
  const title = d.kind === "TREND_DOWN" ? "📉 يوم هبوط عام" : d.kind === "TREND_UP" ? "📈 يوم صعود عام" : "↔️ يوم متذبذب";
  const action = d.kind === "TREND_DOWN" ? "الكول ممنوع والبوت له أولوية وتأكيد أقل" : d.kind === "TREND_UP" ? "البوت ممنوع والكول له أولوية وتأكيد أقل" : "لا اتجاه عام — الإشارات بشروطها العادية";
  return (
    <div className={`rg ${cls}`}>
      <div className="rg-head"><b>{title}</b> <span>قوة {d.strength}/100</span> <small>{action}</small></div>
      <div className="rg-idx">
        {d.indices.map((i) => <span key={i.symbol}><b>{i.symbol}</b> {i.price.toFixed(2)} <small>{i.note}</small></span>)}
        {d.breadthBelowVwap !== null ? <span>تحت VWAP <b>{Math.round(d.breadthBelowVwap * 100)}%</b> <small>من {d.breadthCount} سهم</small></span> : null}
      </div>
      {d.kind !== "CHOP" && missing.length ? (
        <button type="button" className="cor-btn" onClick={() => setWatchlist([...missing, ...watchlist])}>أضف {missing.join(" و")} لاصطياد عقود المؤشر</button>
      ) : null}
    </div>
  );
}
