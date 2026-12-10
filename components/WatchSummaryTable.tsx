"use client";

import React from "react";
import { emptyWatchCard, type WatchCardState } from "@/lib/engine/watchSnapshot";
import { buildSummaryRow, sortSummary, SUMMARY_FRAMES, type SummaryRow, type SummarySortKey, type FrameArrow } from "@/lib/engine/watchSummary";
import { useWatchBoardStore, MAX_WATCH_SYMBOLS, DEFAULT_WATCH_SYMBOLS } from "@/lib/store/watchBoardStore";
import { useSummaryContextStore } from "@/lib/store/summaryContextStore";
import { useOptionsHunterStore } from "@/lib/store/optionsHunterStore";
import { underlyingHeat } from "@/lib/options/heat";
import type { UnderlyingFlowSummary } from "@/lib/marketdata/underlyingFlowBook";
import { useHunterShare, listenHunterShare, SHARE_TTL_MS } from "@/lib/store/hunterShare";

const FRAME_LABEL: Record<string, string> = { "1m": "1m", "5m": "5m", "15m": "15m", "30m": "30m", "1h": "1H", "4h": "4H", "1d": "1D", "1w": "1W" };
const SORTS: Array<{ id: SummarySortKey; label: string }> = [
  { id: "watch", label: "ترتيب القائمة" }, { id: "lean", label: "قوة الترجيح" }, { id: "radar", label: "رادار 4.0" },
  { id: "activate", label: "الأقرب للتفعيل" }, { id: "mtf", label: "توافق الفريمات" }, { id: "change", label: "التغير %" },
  { id: "rvol", label: "RVOL" }, { id: "options", label: "نشاط الخيارات" },
];

const px = (v: number | null) => (v === null || !Number.isFinite(v) ? "—" : v >= 100 ? v.toFixed(2) : v >= 1 ? v.toFixed(2) : v.toFixed(3));
const pct = (v: number | null, d = 1) => (v === null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);

function Arrow({ a, strength }: { a: FrameArrow; strength: number | null }) {
  const cls = a === "up" ? "ws-up" : a === "down" ? "ws-down" : a === "flat" ? "ws-flat" : "ws-none";
  const ch = a === "up" ? "▲" : a === "down" ? "▼" : a === "flat" ? "◆" : "·";
  return <span className={`ws-arrow ${cls}`} title={strength !== null ? `قوة ${strength}` : "لا بيانات"}>{ch}</span>;
}

function SymbolCell({ symbol, index }: { symbol: string; index: number }) {
  const setSlot = useWatchBoardStore((s) => s.setSlot);
  const [editing, setEditing] = React.useState(false);
  const [val, setVal] = React.useState(symbol);
  React.useEffect(() => setVal(symbol), [symbol]);
  if (!editing) return <button type="button" className="ws-sym" title="اضغط لتغيير السهم" onClick={() => setEditing(true)}>{symbol}</button>;
  const commit = () => { if (val.trim() && val.trim().toUpperCase() !== symbol) setSlot(index, val); setEditing(false); };
  return (
    <input className="ws-sym-input" autoFocus value={val} maxLength={12}
      onChange={(e) => setVal(e.target.value.toUpperCase())} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") { setVal(symbol); setEditing(false); } }} />
  );
}

export default function WatchSummaryTable({ cards }: { cards: WatchCardState[] }) {
  const symbols = useWatchBoardStore((s) => s.symbols);
  const addSymbol = useWatchBoardStore((s) => s.addSymbol);
  const removeSymbol = useWatchBoardStore((s) => s.removeSymbol);
  const resetDefaults = useWatchBoardStore((s) => s.resetDefaults);
  const ctx = useSummaryContextStore((s) => s.ctx);
  const localHunterFlows = useOptionsHunterStore((s) => s.underlyingFlows);
  const hunterSnap = useOptionsHunterStore((s) => s.snapshot);
  // The radar usually runs in its own tab: use its broadcast summary when this tab has none.
  const shared = useHunterShare();
  React.useEffect(() => listenHunterShare(), []);
  const [sort, setSort] = React.useState<SummarySortKey>("watch");
  const [filter, setFilter] = React.useState<"all" | "up" | "down">("all");
  const [addVal, setAddVal] = React.useState("");
  const [msg, setMsg] = React.useState<string | null>(null);
  const [flows, setFlows] = React.useState<Record<string, UnderlyingFlowSummary | null>>({});
  const [open, setOpen] = React.useState<string | null>(null);

  // Staggered context loader (MTF / news / earnings) while this screen is open.
  const symbolsRef = React.useRef(symbols);
  symbolsRef.current = symbols;
  React.useEffect(() => {
    const st = useSummaryContextStore.getState();
    st.start(() => symbolsRef.current);
    return () => useSummaryContextStore.getState().stop();
  }, []);

  // Live equity flow from the server (Alpaca) for the first 20 symbols, when configured.
  React.useEffect(() => {
    if (process.env.NEXT_PUBLIC_ALPACA_ENABLED !== "true") return;
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch(`/api/equities/flow?symbols=${encodeURIComponent(symbolsRef.current.slice(0, 20).join(","))}`, { cache: "no-store" });
        if (res.ok && alive) setFlows(((await res.json()) as { flows?: Record<string, UnderlyingFlowSummary | null> }).flows ?? {});
      } catch { /* keep last */ }
    };
    void load();
    const id = setInterval(() => void load(), 20_000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  // Clock lives in state (0 during SSR) so server and client HTML match.
  const [nowMs, setNowMs] = React.useState(0);
  React.useEffect(() => {
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 5_000);
    return () => clearInterval(id);
  }, []);
  const sharedFresh = shared.at > 0 && nowMs > 0 && nowMs - shared.at < SHARE_TTL_MS;
  const localHeat = React.useMemo(() => underlyingHeat(hunterSnap?.rows ?? [], localHunterFlows), [hunterSnap, localHunterFlows]);
  const useShared = !hunterSnap?.rows?.length && sharedFresh;
  const heat = useShared ? shared.heat : localHeat;
  const hunterFlows = useShared ? shared.flows : localHunterFlows;
  const priceInfo: Record<string, { at: number | null; session: string; live: boolean }> = {};
  const rows: Array<{ row: SummaryRow; index: number }> = symbols.map((sym, index) => {
    const found = cards.find((c) => c.symbol === sym) ?? cards[index];
    let card = found && found.symbol === sym ? found : emptyWatchCard(sym);
    const c = ctx[sym];
    // Prefer a fresh Alpaca trade price (< 60 s) over the Yahoo poll.
    const lf = flows[sym] ?? hunterFlows[sym] ?? null;
    let live = false;
    if (nowMs > 0 && lf && lf.lastPrice > 0 && nowMs - lf.timestamp < 60_000) {
      const ref = card.price && card.changePct != null ? card.price / (1 + card.changePct / 100) : null;
      card = { ...card, price: lf.lastPrice, changePct: ref ? ((lf.lastPrice - ref) / ref) * 100 : card.changePct, priceAt: lf.timestamp };
      live = true;
    }
    priceInfo[sym] = { at: card.priceAt ?? card.updatedAt ?? null, session: card.session ?? "regular", live };
    return {
      index,
      row: buildSummaryRow({
        card,
        mtf: c?.mtf?.r ?? null, news: c?.news?.r ?? null, earningsAt: c?.earn?.t ?? null,
        flow: flows[sym] ?? hunterFlows[sym] ?? null, heat: heat.find((h) => h.underlying === sym) ?? null,
      }),
    };
  });
  const sorted = sortSummary(rows.map((r) => r.row), sort);
  const visible = sorted.filter((r) => filter === "all" || r.lean.side === filter);
  const indexOf = (sym: string) => symbols.indexOf(sym);
  const ups = rows.filter((r) => r.row.lean.side === "up").length, downs = rows.filter((r) => r.row.lean.side === "down").length;

  const onAdd = () => {
    const err = addSymbol(addVal);
    setMsg(err);
    if (!err) setAddVal("");
  };

  return (
    <section className="ws" dir="rtl" aria-label="ملخص الأسهم">
      <header className="ws-head">
        <div className="ws-title">
          <strong>ملخص الأسهم</strong>
          <span className="ws-muted">{symbols.length} سهم · ▲ {ups} · ▼ {downs} · الترجيح تصويت موزون بين المحركات وليس احتمال ربح</span>
        </div>
        <div className="ws-tools">
          <select value={filter} onChange={(e) => setFilter(e.target.value as "all" | "up" | "down")}>
            <option value="all">الكل</option><option value="up">ترجيح صاعد</option><option value="down">ترجيح هابط</option>
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value as SummarySortKey)}>{SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
          <input className="ws-add" placeholder="أضف سهم (مثل PLTR)" value={addVal} maxLength={12}
            onChange={(e) => setAddVal(e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === "Enter") onAdd(); }} />
          <button type="button" className="ui-button" onClick={onAdd} disabled={symbols.length >= MAX_WATCH_SYMBOLS}>+ إضافة</button>
          <button type="button" className="ui-button" onClick={() => { if (confirm(`إرجاع القائمة الافتراضية (${DEFAULT_WATCH_SYMBOLS.length} سهم)؟`)) resetDefaults(); }}>افتراضي</button>
          {msg && <span className="ws-msg">{msg}</span>}
        </div>
      </header>
      <div className="ws-wrap">
        <table className="ws-table">
          <thead>
            <tr>
              <th className="ws-x"></th><th>السهم</th><th>السعر</th><th>Δ%</th>
              {SUMMARY_FRAMES.map((f) => <th key={f} className="ws-tf">{FRAME_LABEL[f]}</th>)}
              <th>الترجيح</th><th>التفعيل</th><th>الإبطال</th><th>رادار 4.0</th><th>الحالة</th><th>الهدف 1</th>
              <th>RVOL</th><th>تدفق الصفقات</th><th>الخيارات</th><th>خبر</th><th>أرباح</th><th>الثقة</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => {
              const idx = indexOf(r.symbol);
              const lean = r.lean;
              return (
                <React.Fragment key={r.symbol}>
                  <tr className={`ws-row ws-lean-${lean.side}${r.status !== "ready" ? " ws-loading" : ""}`} onDoubleClick={() => setOpen(open === r.symbol ? null : r.symbol)}>
                    <td className="ws-x"><button type="button" title="حذف من القائمة" onClick={() => removeSymbol(idx)} disabled={symbols.length <= 1}>✕</button></td>
                    <td><SymbolCell symbol={r.symbol} index={idx} /></td>
                    <td className="ws-num"><PriceCell price={r.price} info={priceInfo[r.symbol]} now={nowMs} /></td>
                    <td className={`ws-num ${(r.changePct ?? 0) >= 0 ? "ws-up" : "ws-down"}`}>{pct(r.changePct, 2)}</td>
                    {SUMMARY_FRAMES.map((f) => <td key={f} className="ws-tf"><Arrow a={r.frames[f].arrow} strength={r.frames[f].strength} /></td>)}
                    <td className="ws-lean" title={lean.votes.map((v) => `${v.source}: ${v.value >= 0 ? "+" : ""}${(v.value * 100).toFixed(0)}`).join(" · ") || "لا مصادر كافية"}>
                      {lean.side === "neutral" ? <span className="ws-flat">محايد</span> : (
                        <span className={`ws-lean-cell ${lean.side === "up" ? "ws-up" : "ws-down"}`} dir="rtl">
                          <span>{lean.side === "up" ? "▲ صاعد" : "▼ هابط"}</span>
                          <b><bdi dir="ltr">{lean.strength}%</bdi></b>
                          <em><bdi dir="ltr">{lean.agree}/{lean.voters}</bdi></em>
                          <i className="ws-lean-bar" aria-hidden><i style={{ width: `${Math.min(100, lean.strength)}%` }} /></i>
                        </span>
                      )}
                    </td>
                    <td className="ws-num" title={r.trigger.basis}>{px(r.trigger.activate)}{r.trigger.activateDistPct !== null && <em> {pct(r.trigger.activateDistPct)}</em>}</td>
                    <td className="ws-num" title={r.trigger.basis}>{px(r.trigger.invalidate)}{r.trigger.invalidateDistPct !== null && <em> {pct(r.trigger.invalidateDistPct)}</em>}</td>
                    <td>{r.radar.score === null ? "—" : <><b className={`ws-score ${r.radar.score >= 75 ? "is-hi" : r.radar.score >= 55 ? "is-mid" : ""}`}>{r.radar.score}</b> <em>{r.radar.timing}</em>{r.radar.early && <span className="ws-tag">تجميع مبكر</span>}</>}</td>
                    <td className={`ws-state${r.radar.state && r.radar.state !== "لا تنبيه" ? " is-on" : ""}`} title={r.radar.state ?? ""}>{r.radar.state ?? "—"}</td>
                    <td className="ws-num">{px(r.target1)}</td>
                    <td className={`ws-num ${(r.rvol ?? 0) >= 2 ? "ws-up" : ""}`}>{r.rvol === null ? "—" : `${r.rvol.toFixed(1)}×`}</td>
                    <td>{r.flow ? <span className={r.flow.imbalance5m >= 0.1 ? "ws-up" : r.flow.imbalance5m <= -0.1 ? "ws-down" : ""}>{Math.round(r.flow.imbalance5m * 100)}% · {r.flow.volumeMultiple.toFixed(1)}×{r.flow.accumulation !== "NONE" ? " · تجميع" : ""}</span> : "—"}</td>
                    <td>{r.options ? <OptionsCell o={r.options} /> : "—"}</td>
                    <td>{r.news ? <NewsCell n={r.news} /> : "—"}</td>
                    <td className={r.earningsInDays !== null && r.earningsInDays <= 14 ? "ws-down" : ""}>{r.earningsInDays === null ? "—" : `${Math.max(0, r.earningsInDays).toFixed(0)}d`}</td>
                    <td className="ws-num">{r.dataConfidence ?? "—"}</td>
                  </tr>
                  {open === r.symbol && (
                    <tr className="ws-detail"><td colSpan={13 + SUMMARY_FRAMES.length}>
                      <b>{r.symbol}</b> · {r.situation} · {r.trigger.basis} · مصادر الترجيح: {r.lean.votes.map((v) => `${v.source} ${v.value >= 0 ? "▲" : "▼"}${Math.abs(v.value * 100).toFixed(0)}`).join(" · ") || "—"}
                    </td></tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="ws-foot">اضغط على اسم السهم لتغييره · ✕ للحذف · نقر مزدوج على الصف للتفاصيل · الأسهم: ▲ صاعد ▼ هابط ◆ محايد · بيانات الفريمات والأخبار والأرباح من Yahoo (متأخرة) وتُحدّث تدريجياً.</p>
    </section>
  );
}


/** Options activity: hunt score, which side dominates (call/put), unusual contracts. */
function OptionsCell({ o }: { o: { hunt: number; skew: number; unusual?: number | null } }) {
  const side = Math.abs(o.skew) < 0.05 ? null : o.skew > 0 ? "كول" : "بوت";
  return (
    <span className="ws-opt" dir="rtl" title={`قوة الصيد ${o.hunt} · ${side ? `سيطرة ${side} ${Math.round(Math.abs(o.skew) * 100)}%` : "الكول والبوت متوازنان"}${o.unusual ? ` · ${o.unusual} عقود غير طبيعية` : ""}`}>
      <b><bdi dir="ltr">{o.hunt}</bdi></b>
      <span className={side === "كول" ? "ws-up" : side === "بوت" ? "ws-down" : "ws-flat"}>{side ? <>{side} <bdi dir="ltr">{Math.round(Math.abs(o.skew) * 100)}%</bdi></> : "متوازن"}</span>
      {o.unusual ? <span className="ws-whale"><bdi dir="ltr">{o.unusual}</bdi>🐋</span> : null}
    </span>
  );
}

/** News: tone in words + age in hours (only when recent). */
function NewsCell({ n }: { n: { recent: boolean; tone: string; ageHours: number | null } }) {
  if (!n.recent) return <span className="ws-flat">لا</span>;
  const t = n.tone === "POSITIVE" ? { l: "إيجابي", c: "ws-up" } : n.tone === "NEGATIVE" ? { l: "سلبي", c: "ws-down" } : { l: "خبر", c: "ws-mid" };
  return (
    <span className={`ws-news ${t.c}`} dir="rtl" title="آخر خبر وتوقيته">
      <i aria-hidden />{t.l}{n.ageHours !== null ? <> <bdi dir="ltr">{n.ageHours.toFixed(0)}س</bdi></> : null}
    </span>
  );
}

function ageText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}ث`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}د` : `${Math.round(m / 60)}س`;
}

function PriceCell({ price, info, now }: { price: number | null; info?: { at: number | null; session: string; live: boolean }; now: number }) {
  const age = info?.at && now > 0 ? now - info.at : null;
  const stale = age != null && age > 5 * 60_000;
  const tag = info?.session === "pre" ? "قبل" : info?.session === "post" ? "بعد" : null;
  const title = [
    info?.live ? "سعر لحظي من Alpaca" : "سعر Yahoo (تحديث كل 30 ثانية)",
    tag ? (info?.session === "pre" ? "جلسة ما قبل الافتتاح" : "جلسة ما بعد الإغلاق") : null,
    age != null ? `آخر تحديث قبل ${ageText(age)}` : null,
  ].filter(Boolean).join(" · ");
  return (
    <span className={`ws-price${stale ? " ws-stale" : ""}`} title={title}>
      {info?.live ? <i className="ws-livedot" /> : null}
      {price != null ? price.toFixed(2) : "—"}
      {tag ? <em className="ws-sess">{tag}</em> : null}
      {age != null && age > 90_000 ? <small className="ws-age">{ageText(age)}</small> : null}
    </span>
  );
}
