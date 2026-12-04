"use client";
/**
 * Live paper-trade dock (bottom-left, every screen): each automatic (simulated)
 * entry with its live P&L as if it were your own position — exit at the bid,
 * $ per contract, progress from stop (−) to target (+), time held — and
 * on-screen alerts when a trade opens or closes.
 */
import * as React from "react";
import { useLearnStore, type PaperEvent } from "@/lib/store/learnStore";
import { livePnl, type PaperTrade } from "@/lib/options/paperSim";

const EVENT_MS = 15_000;
const sign = (x: number, d = 0) => `${x >= 0 ? "+" : ""}${x.toFixed(d)}`;
const held = (ms: number) => (ms < 3_600_000 ? `${Math.max(1, Math.round(ms / 60_000))}د` : ms < 86_400_000 ? `${(ms / 3_600_000).toFixed(1)}س` : `${Math.round(ms / 86_400_000)}ي`);

function Bar({ p }: { p: number }) {
  // centre = entry; left half → stop, right half → target
  const w = Math.abs(p) * 50;
  return (
    <span className="pd-bar" title="من الوقف (يسار) إلى الهدف (يمين)">
      <i className={p >= 0 ? "pd-up" : "pd-dn"} style={p >= 0 ? { left: "50%", width: `${w}%` } : { right: "50%", width: `${w}%` }} />
      <em />
    </span>
  );
}

function Row({ t, now }: { t: PaperTrade; now: number }) {
  const pl = livePnl(t);
  return (
    <div className="pd-row">
      <b className="pd-sym">{t.label}</b>
      <span className="pd-px">{t.entry} → <b>{t.lastBid ?? "—"}</b></span>
      <span className={`pd-pl ${pl && pl.pct >= 0 ? "co-call" : "co-put"}`}>{pl ? `${sign(pl.pct)}%` : "—"}<small>{pl ? ` ${sign(pl.dollars)}$` : ""}</small></span>
      {pl ? <Bar p={pl.progress} /> : <span className="pd-bar" />}
      <small className="pd-meta">وقف {t.stop} · هدف {t.target} · {now ? held(now - t.entryAt) : ""}{now && now - t.lastAt > 180_000 ? " · ⚠ السعر قديم" : ""}</small>
    </div>
  );
}

function EventCard({ e, onClose }: { e: PaperEvent; onClose: () => void }) {
  const cls = e.type === "open" ? "pe-open" : e.type === "win" ? "pe-win" : e.type === "loss" ? "pe-loss" : "pe-time";
  const title = e.type === "open" ? "🤖 دخول آلي (محاكاة)" : e.type === "win" ? "🎯 تحقق الهدف" : e.type === "loss" ? "🛑 ضرب الوقف" : "⏱ خروج بالوقت";
  return (
    <div className={`pe ${cls}`} role="status">
      <button type="button" onClick={onClose} aria-label="إغلاق">✕</button>
      <b>{title}</b>
      <div className="pe-sym">{e.label}</div>
      {e.type === "open"
        ? <div>دخول <b>{e.entry}</b> · وقف {e.stop} · هدف {e.target} <small>({Math.round(e.entry * 100)}$ للعقد)</small></div>
        : <div>{e.entry} → <b>{e.exit}</b> · <b className={(e.pct ?? 0) >= 0 ? "co-call" : "co-put"}>{sign(e.pct ?? 0)}%</b> <small>({sign(Math.round(((e.exit ?? 0) - e.entry) * 100))}$ للعقد)</small></div>}
    </div>
  );
}

export function PaperLiveDock() {
  const trades: PaperTrade[] = useLearnStore((s) => s.trades);
  const events: PaperEvent[] = useLearnStore((s) => s.events);
  const alertsOn: boolean = useLearnStore((s) => s.alertsOn);
  const setAlertsOn = useLearnStore((s) => s.setAlertsOn);
  const dismiss = useLearnStore((s) => s.dismissEvent);
  const [open, setOpen] = React.useState(false);
  const [now, setNow] = React.useState(0);
  React.useEffect(() => { setNow(Date.now()); const id = setInterval(() => setNow(Date.now()), 5_000); return () => clearInterval(id); }, []);
  // auto-dismiss alerts
  React.useEffect(() => {
    if (!now) return;
    for (const e of events) if (now - e.at > EVENT_MS) dismiss(e.id);
  }, [now, events, dismiss]);

  const openTrades = trades.filter((t) => t.status === "OPEN" && (t.source ?? "go") === "go");
  const pls = openTrades.map(livePnl).filter((x): x is NonNullable<typeof x> => x !== null);
  const totalUsd = pls.reduce((s, p) => s + p.dollars, 0);
  const avgPct = pls.length ? pls.reduce((s, p) => s + p.pct, 0) / pls.length : null;
  const winning = pls.filter((p) => p.pct > 0).length;
  const live = now ? events.filter((e) => now - e.at <= EVENT_MS) : [];

  return (
    <>
      {alertsOn && live.length ? (
        <div className="pe-stack">{live.slice(0, 4).map((e) => <EventCard key={e.id} e={e} onClose={() => dismiss(e.id)} />)}</div>
      ) : null}
      {openTrades.length || open ? (
        <div className={`pd${open ? " is-open" : ""}`}>
          <button type="button" className="pd-head" onClick={() => setOpen((x) => !x)}>
            <span>🤖 صفقات المحاكاة المفتوحة <b>{openTrades.length}</b></span>
            {avgPct !== null ? <span className={totalUsd >= 0 ? "co-call" : "co-put"}>{sign(avgPct, 1)}% · {sign(totalUsd)}$</span> : null}
            <small>{pls.length ? `${winning}/${pls.length} رابحة` : ""}</small>
            <span>{open ? "▾" : "▴"}</span>
          </button>
          {open ? (
            <div className="pd-body">
              {openTrades.length ? openTrades.map((t) => <Row key={t.id} t={t} now={now} />) : <p className="pd-empty">لا توجد صفقات مفتوحة.</p>}
              <div className="pd-foot">
                <label><input type="checkbox" checked={alertsOn} onChange={(e) => setAlertsOn(e.target.checked)} /> تنبيهات الدخول والخروج على الشاشة</label>
                <small>الربح/الخسارة محسوب لو بعت الآن بسعر العرض · $ لكل عقد واحد · محاكاة وليست صفقات حقيقية</small>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
