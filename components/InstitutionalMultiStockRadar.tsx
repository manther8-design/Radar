"use client";

import React from "react";
import { useWatchBoard } from "@/hooks/useWatchBoard";
import { useAlertStore } from "@/lib/store/alertStore";
import { useWatchBoardStore } from "@/lib/store/watchBoardStore";
import { notify, playChime, unlockAudio } from "@/lib/alerts/delivery";
import type { WatchCardState } from "@/lib/engine/watchSnapshot";

type RadarSide = "buy" | "sell" | "neutral";
type RadarStatus = "strong" | "early" | "watch" | "conflict" | "weak";
type RadarRow = {
  card: WatchCardState;
  side: RadarSide;
  score: number;
  quality: number;
  agreement: number;
  status: RadarStatus;
  reasons: string[];
};

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));

function rankCard(card: WatchCardState): RadarRow {
  const votes: Array<{ side: RadarSide; strength: number; name: string }> = [
    { side: card.preSide, strength: card.preReadiness, name: "Pre-Wave" },
    { side: card.smartSide, strength: card.smartReadiness, name: "Smart Money" },
    { side: card.crashSide, strength: card.crashRisk, name: "Crash Catch" },
    { side: card.visionBias === "bullish" ? "buy" : card.visionBias === "bearish" ? "sell" : "neutral", strength: card.visionScore, name: "Wave Vision" },
    { side: card.pivotBias === "wait" ? "neutral" : card.pivotBias, strength: card.pivotScore, name: "Pivot" },
    { side: card.trendLean === "up" ? "buy" : card.trendLean === "down" ? "sell" : "neutral", strength: Math.max(card.upProb, card.downProb), name: "Trend Odds" },
  ].filter((x) => x.strength >= 25 && x.side !== "neutral");

  const buy = votes.filter((x) => x.side === "buy");
  const sell = votes.filter((x) => x.side === "sell");
  const buyPower = buy.reduce((s, x) => s + x.strength, 0);
  const sellPower = sell.reduce((s, x) => s + x.strength, 0);
  const total = buyPower + sellPower;
  const side: RadarSide = total < 75 || Math.abs(buyPower - sellPower) < 25 ? "neutral" : buyPower > sellPower ? "buy" : "sell";
  const aligned = side === "buy" ? buy : side === "sell" ? sell : [];
  const opposing = side === "buy" ? sell : side === "sell" ? buy : [];
  const agreement = votes.length ? Math.round(aligned.length / votes.length * 100) : 0;
  const weightedStrength = aligned.length ? aligned.reduce((s, x) => s + x.strength, 0) / aligned.length : 0;
  const directionOdds = side === "buy" ? card.upProb : side === "sell" ? card.downProb : 0;
  const raw = side === "neutral" ? Math.max(card.preReadiness, card.smartReadiness, card.visionScore, card.pivotScore) * 0.55 : weightedStrength * 0.58 + agreement * 0.22 + directionOdds * 0.20;
  const extensionPenalty = Math.max(0, Math.abs(card.changePct ?? 0) - 2.5) * 3.5;
  const score = Math.round(clamp(raw - extensionPenalty));
  const earlyFactor = side === "buy" ? card.preSide === "buy" && card.preReadiness >= 48 : side === "sell" ? card.preSide === "sell" && card.preReadiness >= 48 : false;
  const quality = Math.round(clamp(score + (earlyFactor ? 8 : 0) - extensionPenalty));
  const conflict = opposing.length >= 2 || (buy.length > 0 && sell.length > 0 && Math.abs(buyPower - sellPower) < 35);
  let status: RadarStatus = "watch";
  if (card.status !== "ready" || card.barCount < 16) status = "weak";
  else if (conflict) status = "conflict";
  else if (side !== "neutral" && score >= 78 && agreement >= 60) status = "strong";
  else if (side !== "neutral" && earlyFactor && score >= 58) status = "early";
  else if (side === "neutral" || score < 45) status = "weak";
  const reasons = aligned.map((x) => `${x.name} ${Math.round(x.strength)}%`);
  if (extensionPenalty > 0) reasons.push("خصم بسبب امتداد الحركة");
  if (conflict) reasons.push("تعارض بين المحركات");
  return { card, side, score, quality, agreement, status, reasons };
}

const statusText: Record<RadarStatus, string> = {
  strong: "فرصة قوية",
  early: "دخول مبكر",
  watch: "مراقبة",
  conflict: "تعارض محركات",
  weak: "غير مكتملة",
};

export default function InstitutionalMultiStockRadar() {
  const { cards, refreshing, refresh } = useWatchBoard();
  const notifications = useAlertStore((s) => s.settings.notifications);
  const sound = useAlertStore((s) => s.settings.sound);
  const push = useAlertStore((s) => s.push);
  const [filter, setFilter] = React.useState<"all" | "buy" | "sell" | "active">("all");
  const [outcomes, setOutcomes] = React.useState<{ wins: number; losses: number }>({ wins: 0, losses: 0 });
  const [hydrated, setHydrated] = React.useState(false);

  React.useEffect(() => {
    try {
      const saved = localStorage.getItem("institutional-radar-outcomes-v1");
      if (saved) setOutcomes(JSON.parse(saved));
    } catch {}
    setHydrated(true);
  }, []);

  const rows = React.useMemo(() => cards.map(rankCard).sort((a, b) => {
    const priority = (x: RadarStatus) => x === "strong" ? 5 : x === "early" ? 4 : x === "watch" ? 3 : x === "conflict" ? 2 : 1;
    return priority(b.status) - priority(a.status) || b.quality - a.quality || b.score - a.score;
  }), [cards]);

  React.useEffect(() => {
    if (!hydrated) return;
    const eligible = rows.filter((r) => r.status === "strong" || r.status === "early");
    if (!eligible.length) return;
    let previous: Record<string, string> = {};
    try { previous = JSON.parse(localStorage.getItem("institutional-radar-alert-state-v1") || "{}"); } catch {}
    const next = { ...previous };
    const events = [];
    for (const row of eligible) {
      const state = `${row.side}-${row.status}`;
      if (previous[row.card.symbol] === state) continue;
      next[row.card.symbol] = state;
      events.push({
        id: `radar-${row.card.symbol}-${state}-${Math.floor(Date.now() / 60000)}`,
        rule: "preWave" as const,
        time: Date.now(),
        title: `${row.card.symbol} · ${statusText[row.status]}`,
        headline: row.side === "buy" ? "فرصة شراء مرشحة" : "فرصة بيع مرشحة",
        figure: `${row.quality}/100`,
        body: `${statusText[row.status]} · توافق ${row.agreement}% · ${row.reasons.slice(0, 3).join("، ")}`,
        tone: row.side === "buy" ? "buy" as const : "sell" as const,
        symbol: row.card.symbol,
        replay: false,
      });
    }
    try { localStorage.setItem("institutional-radar-alert-state-v1", JSON.stringify(next)); } catch {}
    if (events.length) {
      push(events);
      unlockAudio();
      if (sound) playChime("warn");
      if (notifications) for (const event of events) notify(event.title, event.body, event.id, !sound);
    }
  }, [rows, hydrated, push, sound, notifications]);

  const visible = rows.filter((r) => {
    if (filter === "buy") return r.side === "buy";
    if (filter === "sell") return r.side === "sell";
    if (filter === "active") return r.status === "strong" || r.status === "early";
    return true;
  });
  const activeCount = rows.filter((r) => r.status === "strong" || r.status === "early").length;
  const record = (win: boolean) => {
    const next = { wins: outcomes.wins + (win ? 1 : 0), losses: outcomes.losses + (win ? 0 : 1) };
    setOutcomes(next);
    try { localStorage.setItem("institutional-radar-outcomes-v1", JSON.stringify(next)); } catch {}
  };
  const total = outcomes.wins + outcomes.losses;

  return (
    <section className="institutional-radar" dir="rtl">
      <header className="ir-head">
        <div>
          <strong>Institutional Multi-Stock Radar</strong>
          <small>مسح تلقائي لقائمة المراقبة · تحديث دوري · لا يمثل احتمال نجاح إحصائي</small>
        </div>
        <div className="ir-actions">
          <span className={refreshing ? "ir-live is-refreshing" : "ir-live"}>{refreshing ? "يتم التحديث" : "مراقبة دورية"}</span>
          <button type="button" onClick={refresh} disabled={refreshing}>{refreshing ? "…" : "تحديث الآن"}</button>
        </div>
      </header>
      <div className="ir-summary">
        <div><small>الأسهم المفحوصة</small><b>{cards.filter((c) => c.status === "ready").length}/{cards.length}</b></div>
        <div><small>فرص نشطة</small><b>{activeCount}</b></div>
        <div><small>شراء</small><b>{rows.filter((r) => r.side === "buy" && r.status !== "weak").length}</b></div>
        <div><small>بيع</small><b>{rows.filter((r) => r.side === "sell" && r.status !== "weak").length}</b></div>
        <div><small>نتائج معايرة</small><b>{total ? `${Math.round(outcomes.wins / total * 100)}% (${total})` : "—"}</b></div>
      </div>
      <nav className="ir-filters" aria-label="تصفية الرادار">
        {([["all", "الكل"], ["buy", "شراء"], ["sell", "بيع"], ["active", "الفرص النشطة"]] as const).map(([key, label]) => (
          <button key={key} type="button" className={filter === key ? "active" : ""} onClick={() => setFilter(key)}>{label}</button>
        ))}
      </nav>
      <div className="ir-table-wrap">
        <table className="ir-table">
          <thead><tr><th>السهم</th><th>السعر</th><th>الاتجاه</th><th>التقييم</th><th>جودة الفرصة</th><th>التوافق</th><th>الحالة</th><th>المحركات</th></tr></thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.card.symbol}>
                <td><b>{r.card.symbol}</b><small>{r.card.barCount} شمعة</small></td>
                <td>{r.card.price == null ? "—" : r.card.price.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>
                <td className={`ir-side ${r.side}`}>{r.side === "buy" ? "شراء" : r.side === "sell" ? "بيع" : "محايد"}</td>
                <td><b>{r.score}</b>/100</td>
                <td><b>{r.quality}</b>/100</td>
                <td>{r.agreement}%</td>
                <td><span className={`ir-status ${r.status}`}>{statusText[r.status]}</span></td>
                <td className="ir-reasons">{r.reasons.length ? r.reasons.join(" · ") : r.card.summary}</td>
              </tr>
            ))}
            {!visible.length && <tr><td colSpan={8} className="ir-empty">لا توجد نتائج ضمن التصفية الحالية.</td></tr>}
          </tbody>
        </table>
      </div>
      <footer className="ir-foot">
        <span>مصدر المسح: بيانات OHLC من خدمة Yahoo عبر API المشروع؛ ليست تدفق أوامر مؤسسي مباشر.</span>
        <span>تسجيل نتائج الرادار يدويًا:</span>
        <button type="button" onClick={() => record(true)}>رابحة</button>
        <button type="button" onClick={() => record(false)}>خاسرة</button>
      </footer>
    </section>
  );
}
