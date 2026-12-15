"use client";

import { Top10Board } from "@/components/Top10Board";
import { HunterWatchlistEditor } from "@/components/HunterWatchlistEditor";
import { RegimeBanner } from "@/components/RegimeBanner";
import { PremarketScanner } from "@/components/PremarketScanner";
import { PaperPerformance } from "@/components/PaperPerformance";
import React from "react";
import { useOptionsHunterStore, type HunterSortKey } from "@/lib/store/optionsHunterStore";
import type { HunterRow } from "@/lib/options/hunterEngine";
import { PRICE_BUCKETS, type SensitivityMode } from "@/lib/options/scanner";
import { buildOptionsSetup, integrateOpportunity } from "@/lib/options/integrated";
import { whaleLabel, explosionLabel } from "@/lib/options/scoring";
import { contractLabel } from "@/lib/options/occ";
import { unlockAudio } from "@/lib/alerts/delivery";
import { nyTradingDate, reportToCsv, groupBets, type DailyReport } from "@/lib/options/dailyReport";
import { SaveStatusChip } from "@/components/SaveStatus";
import { underlyingHeat } from "@/lib/options/heat";
import { useRiskStore } from "@/lib/store/riskStore";
import { earningsBeforeExpiry } from "@/lib/options/scoring";
import { useTopBoardStore } from "@/lib/store/topBoardStore";
import { SESSION_LABEL } from "@/lib/options/session";

type Tab = "top10" | "premarket" | "perf" | "hot" | "early" | "whale" | "accel" | "awakening" | "strikes" | "traps" | "lifecycle" | "alerts" | "memory" | "report";
/** Primary destinations (always visible) and analyst tools (hidden in Focus mode). */
const PRIMARY: Array<{ id: Tab; label: string; icon: string }> = [
  { id: "top10", label: "غرفة القيادة", icon: "◆" },
  { id: "premarket", label: "ما قبل الافتتاح", icon: "◐" },
  { id: "perf", label: "الأداء والتعلّم", icon: "▲" },
];
const TOOLS: Array<{ id: Tab; label: string }> = [
  { id: "hot", label: "الأسهم الساخنة" }, { id: "early", label: "Top Early" }, { id: "whale", label: "Whale Radar" }, { id: "accel", label: "Acceleration" },
  { id: "awakening", label: "Awakening" }, { id: "strikes", label: "Multi-Strike" }, { id: "traps", label: "Trap Detection" },
  { id: "lifecycle", label: "Lifecycle" }, { id: "alerts", label: "Alerts" }, { id: "memory", label: "Memory" }, { id: "report", label: "تقرير اليوم" },
];
type ViewMode = "focus" | "analyst";
const VIEW_KEY = "oft-view-mode";
const SORTS: Array<{ id: HunterSortKey; label: string }> = [
  { id: "early", label: "Early Score" }, { id: "whale", label: "Whale Score" }, { id: "acceleration", label: "Acceleration" },
  { id: "explosion", label: "Explosion" }, { id: "quality", label: "الجودة (Quality)" }, { id: "volume", label: "الحجم (Volume)" },
  { id: "openInterest", label: "الاهتمام المفتوح (OI)" }, { id: "volOi", label: "Vol/OI" }, { id: "premiumFlow", label: "Premium Flow" },
  { id: "dataConfidence", label: "Data Confidence" }, { id: "lowestPremium", label: "Lowest Premium" },
  { id: "relativeVolume", label: "Relative Volume" }, { id: "largeTrades", label: "Large Trades" },
];
const MODES: Array<{ id: SensitivityMode; label: string }> = [
  { id: "conservative", label: "Conservative" }, { id: "balanced", label: "Balanced" }, { id: "aggressive", label: "Aggressive" }, { id: "ultra-early", label: "Ultra Early" },
];

const f = (n: number | null | undefined, d = 2) => (n === null || n === undefined || !Number.isFinite(n) ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: 0 }));
const money = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${Math.round(n)}`);
const tone = (s: number) => (s >= 75 ? "co-hi" : s >= 55 ? "co-mid" : s >= 35 ? "co-lo" : "co-none");

function sortValue(r: HunterRow, k: HunterSortKey): number {
  switch (k) {
    case "early": return r.early.score;
    case "whale": return r.whale.score;
    case "acceleration": return r.acceleration.score;
    case "explosion": return r.explosion.score;
    case "quality": return r.quality.score;
    case "premiumFlow": return r.metrics.premiumFlow.total15m;
    case "dataConfidence": return r.dataConfidence.score;
    case "lowestPremium": return -(r.metrics.premium ?? 1e9);
    case "relativeVolume": return r.metrics.volumeRatio5m;
    case "largeTrades": return r.metrics.largeTrades15m;
    case "volume": return r.metrics.dayVolume ?? -1;
    case "openInterest": return r.metrics.openInterest ?? -1;
    case "volOi": return r.metrics.volOi ?? -1;
    default: return r.early.score;
  }
}

/** Clickable column header: sorts the table from highest to lowest. */
function SortTh({ k, cur, set, children }: { k: HunterSortKey; cur: HunterSortKey; set: (k: HunterSortKey) => void; children: React.ReactNode }) {
  return <th className={`co-sortable${cur === k ? " is-sorted" : ""}`} onClick={() => set(k)} title="ترتيب من الأعلى">{children}{cur === k ? " ▼" : ""}</th>;
}

export default function CheapOptionsRadar({ overlay = false, page = false, onClose }: { overlay?: boolean; page?: boolean; onClose?: () => void } = {}) {
  const st = useOptionsHunterStore();
  const [tab, setTab] = React.useState<Tab>("top10");
  const [selected, setSelected] = React.useState<string | null>(null);
  const [fullState, setFull] = React.useState(false);
  const full = overlay || page || fullState;
  React.useEffect(() => { void useOptionsHunterStore.persist.rehydrate(); void useRiskStore.persist.rehydrate(); void useOptionsHunterStore.getState().checkTelegram(); }, []);
  const [tgMsg, setTgMsg] = React.useState<string | null>(null);
  const [view, setViewState] = React.useState<ViewMode>("focus");
  React.useEffect(() => { try { const v = window.localStorage.getItem(VIEW_KEY); if (v === "focus" || v === "analyst") setViewState(v); } catch { /* storage unavailable */ } }, []);
  const setView = (v: ViewMode) => {
    setViewState(v);
    try { window.localStorage.setItem(VIEW_KEY, v); } catch { /* storage unavailable */ }
    if (v === "focus" && TOOLS.some((t) => t.id === tab)) setTab("top10");
  };
  const goCount = useTopBoardStore((s) => s.board.entries.filter((e) => e.signal?.state === "GO").length);
  const focus = view === "focus";

  const snap = st.snapshot;
  const fl = st.filters;
  const footprintIds = new Set<string>();
  for (const fp of snap?.footprints ?? []) if (fp.adjacentCluster) for (const r of snap!.rows) if (r.contract.underlying === fp.underlying && r.contract.expiration === fp.expiration && r.contract.right === fp.right && fp.adjacentCluster.includes(r.contract.strike)) footprintIds.add(r.contract.id);

  const rows = (snap?.rows ?? []).filter((r) => {
    if (fl.symbol && !r.contract.underlying.includes(fl.symbol.toUpperCase())) return false;
    if (fl.right !== "all" && r.contract.right !== fl.right) return false;
    if (r.whale.score < fl.minWhale || r.early.score < fl.minEarly || r.quality.score < fl.minQuality) return false;
    if (r.metrics.spreadPct !== null && r.metrics.spreadPct > fl.maxSpreadPct) return false;
    if (fl.excludeTrap && r.trap.score >= 45) return false;
    if (fl.requireConfirmation && r.confirmation.score < 40) return false;
    if (fl.onlyEligible && !r.eligibility.eligible) return false;
    switch (tab) {
      case "whale": return r.whale.score >= 30;
      case "accel": return r.acceleration.flags.length > 0;
      case "awakening": return r.phase === "AWAKENING" || r.lastTransition?.to === "AWAKENING" || r.phaseTransition?.to === "AWAKENING";
      case "traps": return r.trap.score >= 25;
      default: return true;
    }
  }).sort((a, b) => sortValue(b, st.sortKey) - sortValue(a, st.sortKey));
  const sel = selected ? snap?.rows.find((r) => r.contract.id === selected) ?? null : null;

  const feedBadge = st.feedState === "live" ? "LIVE" : st.feedState === "delayed" ? "DELAYED" : st.feedState === "no-live-data" ? "NO LIVE DATA" : st.feedState === "error" ? "ERROR" : st.feedState === "starting" ? "CONNECTING" : "STOPPED";

  return (
    <section className={`cor${full ? " cor-full" : ""}`} dir="rtl">
      <header className="cor-head">
        <div className="cor-title">
          <span className="cor-mark" aria-hidden>◆</span>
          <div className="cor-brand">
            <strong>رادار الحيتان</strong>
            <small>Cheap Options Whale Hunter</small>
          </div>
          <span className={`cor-session cor-session-${st.session.toLowerCase()}`}><i />{SESSION_LABEL[st.session]}</span>
          <span className={`cor-badge cor-badge-${feedBadge.toLowerCase().replace(/\s+/g, "-")}`}>{feedBadge}</span>
          {st.testMode && <span className="cor-badge cor-badge-test">TEST · INDICATIVE FEED</span>}
          {st.provider && <span className="cor-badge">{st.provider}</span>}
          {st.tradeLevelAvailable === false && <span className="cor-badge cor-badge-warn" title="لا توجد صفقات فردية — اتجاه الشراء/البيع تقديري">Snapshot-only</span>}
          <SaveStatusChip />
          {snap && <span className="cor-muted num">{snap.tracked} عقد · {st.lastCycleAt ? new Date(st.lastCycleAt).toLocaleTimeString("en-GB") : "—"}</span>}
        </div>
        <div className="cor-actions">
          <div className="cor-seg" role="group" aria-label="طريقة العرض">
            <button type="button" className={focus ? "is-on" : ""} onClick={() => setView("focus")} title="ما تحتاجه وقت التداول فقط">تركيز</button>
            <button type="button" className={!focus ? "is-on" : ""} onClick={() => setView("analyst")} title="كل الأدوات والجداول والفلاتر">محلل</button>
          </div>
          <button type="button" className={st.running ? "cor-btn cor-btn-stop" : "cor-btn cor-btn-go"} onClick={() => (st.running ? st.stop() : st.start())}>{st.running ? "■ إيقاف" : "▶ تشغيل الماسح"}</button>
          {st.telegram.configured
            ? <button type="button" className="cor-btn cor-btn-icon" title={`اختبار تيليجرام · ${st.telegram.sent} sent${st.telegram.lastError ? ` · ${st.telegram.lastError}` : ""}`} onClick={async () => setTgMsg(await st.testTelegram())}>✈</button>
            : <span className="cor-badge" title="TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID">Telegram غير مهيأ</span>}
          <button type="button" className="cor-btn cor-btn-icon" title={st.soundOn ? "الصوت يعمل" : "الصوت متوقف"} onClick={() => { unlockAudio(); st.toggleSound(); }}>{st.soundOn ? "🔔" : "🔕"}</button>
          {page
            ? <a className="cor-btn" href="/" target="_blank" rel="noopener" title="فتح الشاشة الرئيسية في تبويب جديد">الشاشة الرئيسية ↗</a>
            : overlay
              ? <button type="button" className="cor-btn cor-btn-icon" title="إغلاق" onClick={onClose}>✕</button>
              : <button type="button" className="cor-btn cor-btn-icon" title={full ? "تصغير" : "شاشة كاملة"} onClick={() => setFull((v: boolean) => !v)}>{full ? "⤡" : "⤢"}</button>}
        </div>
      </header>

      <RegimeBanner />
      <details className="cor-settings" open={!focus || undefined} key={focus ? "f" : "a"}>
        <summary>⚙ قائمة الأسهم وإعدادات الماسح <small className="num">{st.watchlist.length} سهم · ${st.premiumMin}–${st.premiumMax} · DTE {st.dteMin}–{st.dteMax}</small></summary>
        <HunterWatchlistEditor />
        {st.scanExtras.length > 0 && (
          <p className="cor-extras" dir="rtl">⚡ مضاف اليوم تلقائياً من فحص ما قبل الافتتاح (أقوى المتحركين): <b className="num">{st.scanExtras.join(" · ")}</b> — لا يُحفظ في قائمتك.</p>
        )}
        <div className="cor-config">
          <label>الوضع<select value={st.mode} onChange={(e) => st.setMode(e.target.value as SensitivityMode)}>{MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
          <label>نطاق السعر<select value={st.premiumMin === 0.1 && st.premiumMax === 0.3 ? "default" : PRICE_BUCKETS.find((b) => b.min === st.premiumMin)?.id ?? "default"} onChange={(e) => { const b = PRICE_BUCKETS.find((x) => x.id === e.target.value); st.setRange(b ? { premiumMin: b.min, premiumMax: Number.isFinite(b.max) ? b.max : 50 } : { premiumMin: 0.1, premiumMax: 0.3 }); }}>
            <option value="default">$0.10–$0.30 (افتراضي)</option>
            {PRICE_BUCKETS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
          </select></label>
          <label>DTE من<input type="number" min={0} max={365} value={st.dteMin} onChange={(e) => st.setRange({ dteMin: Number(e.target.value) })} /></label>
          <label>إلى<input type="number" min={1} max={730} value={st.dteMax} onChange={(e) => st.setRange({ dteMax: Number(e.target.value) })} /></label>
          {!focus && <label>ترتيب<select value={st.sortKey} onChange={(e) => st.setSort(e.target.value as HunterSortKey)}>{SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>}
        </div>
      </details>
      {tgMsg && <p className="cor-warn" onClick={() => setTgMsg(null)}>{tgMsg}</p>}
      {!focus && <FlowStrip />}
      {!focus && TOOLS.some((t) => t.id === tab) && <div className="cor-filters">
        <input placeholder="Symbol" value={fl.symbol} onChange={(e) => st.setFilters({ symbol: e.target.value })} />
        <select value={fl.right} onChange={(e) => st.setFilters({ right: e.target.value as "all" | "call" | "put" })}><option value="all">CALL+PUT</option><option value="call">CALL</option><option value="put">PUT</option></select>
        <label>Whale ≥<input type="number" value={fl.minWhale} onChange={(e) => st.setFilters({ minWhale: Number(e.target.value) })} /></label>
        <label>Early ≥<input type="number" value={fl.minEarly} onChange={(e) => st.setFilters({ minEarly: Number(e.target.value) })} /></label>
        <label>Quality ≥<input type="number" value={fl.minQuality} onChange={(e) => st.setFilters({ minQuality: Number(e.target.value) })} /></label>
        <label>Spread ≤<input type="number" value={fl.maxSpreadPct} onChange={(e) => st.setFilters({ maxSpreadPct: Number(e.target.value) })} />%</label>
        <label><input type="checkbox" checked={fl.excludeTrap} onChange={(e) => st.setFilters({ excludeTrap: e.target.checked })} />استبعاد الفخاخ</label>
        <label><input type="checkbox" checked={fl.requireConfirmation} onChange={(e) => st.setFilters({ requireConfirmation: e.target.checked })} />تأكيد السهم</label>
        <label><input type="checkbox" checked={fl.onlyEligible} onChange={(e) => st.setFilters({ onlyEligible: e.target.checked })} />المؤهل فقط</label>
      </div>}

      {st.feedState === "no-live-data" || (!st.running && !snap) ? (
        <div className="cor-empty">
          <b>NO LIVE DATA</b>
          <p>{st.feedState === "no-live-data" ? (st.feedMessage ?? "لا يوجد مزود بيانات خيارات مهيأ على الخادم.") : "الماسح متوقف. اضغط «تشغيل الماسح» لبدء جلب سلاسل الخيارات من المزود."}</p>
          <p className="cor-muted">يتطلب مفاتيح Alpaca (<code>ALPACA_API_KEY_ID</code> و<code>ALPACA_API_SECRET_KEY</code>) أو <code>MASSIVE_API_KEY</code> في متغيرات بيئة الخادم (وليس NEXT_PUBLIC). لا يتم عرض أي عقود أو صفقات أو نشاط حيتان بدون بيانات حقيقية.</p>
        </div>
      ) : (
        <>
          {st.feedMessage && <p className="cor-warn">{st.feedMessage}</p>}
          <nav className="cor-nav">
            <div className="cor-nav-main">
              {PRIMARY.map((t) => (
                <button key={t.id} type="button" className={tab === t.id ? "is-on" : ""} onClick={() => setTab(t.id)}>
                  <span className="cor-nav-ic" aria-hidden>{t.icon}</span>{t.label}
                  {t.id === "top10" && goCount > 0 ? <span className="cor-nav-go num">{goCount}</span> : null}
                </button>
              ))}
            </div>
            {!focus && (
              <div className="cor-tabs">
                <span className="cor-tabs-l">أدوات المحلل</span>
                {TOOLS.map((t) => <button key={t.id} type="button" className={tab === t.id ? "is-on" : ""} onClick={() => setTab(t.id)}>{t.label}{t.id === "alerts" && st.alerts.length ? ` (${st.alerts.length})` : ""}</button>)}
              </div>
            )}
          </nav>
          {tab === "top10" ? <Top10Board testMode={st.testMode} /> : tab === "premarket" ? <PremarketScanner /> : tab === "perf" ? <PaperPerformance /> : tab === "hot" ? <HotView onPick={(sym) => { st.setFilters({ symbol: sym }); setTab("early"); }} /> : tab === "strikes" ? <StrikesView /> : tab === "report" ? <ReportView /> : tab === "alerts" ? <AlertsView /> : tab === "memory" ? <MemoryView /> : tab === "lifecycle" ? <LifecycleView rows={rows} onSelect={setSelected} /> : (
            <div className="cor-tablewrap">
              <table className="cor-table">
                <thead><tr>
                  <th>Symbol</th><th>Und</th><th>Chg%</th><th>Type</th><th>Strike</th><th>Exp</th><th>DTE</th><th>Premium</th><th>Bid</th><th>Ask</th><th>Spread%</th>
                  <SortTh k="volume" cur={st.sortKey} set={st.setSort}>Volume</SortTh><SortTh k="openInterest" cur={st.sortKey} set={st.setSort}>OI</SortTh><SortTh k="volOi" cur={st.sortKey} set={st.setSort}>Vol/OI</SortTh><th>IV</th><th>Δ</th><th>Γ</th><th>Θ</th><th>Trades</th><th>Large</th><th>Buy</th><th>Sell</th><th>Net</th>
                  <SortTh k="premiumFlow" cur={st.sortKey} set={st.setSort}>Prem Flow</SortTh><th>Prem Vel</th><SortTh k="whale" cur={st.sortKey} set={st.setSort}>Whale</SortTh><SortTh k="early" cur={st.sortKey} set={st.setSort}>Early</SortTh><SortTh k="acceleration" cur={st.sortKey} set={st.setSort}>Accel</SortTh><SortTh k="quality" cur={st.sortKey} set={st.setSort}>Quality</SortTh><th>Und.</th><th>Explosion</th><th>Trap</th><th>Data</th><th>State</th>
                </tr></thead>
                <tbody>
                  {rows.slice(0, 150).map((r) => {
                    const m = r.metrics, w15 = m.windows[900];
                    return (
                      <tr key={r.contract.id} className={`${selected === r.contract.id ? "is-sel" : ""}${r.eligibility.eligible ? "" : " is-dim"}`} onClick={() => setSelected(r.contract.id)}>
                        <td><b>{r.contract.underlying}</b></td><td>{f(m.underlyingPrice)}</td><td>{f(m.underlying?.changePct)}</td>
                        <td className={r.contract.right === "call" ? "co-call" : "co-put"}>{r.contract.right.toUpperCase()}</td>
                        <td>{r.contract.strike}</td><td>{r.contract.expiration.slice(5)}</td><td>{f(m.dte, 1)}</td><td><b>{f(m.premium)}</b></td>
                        <td>{f(m.bid)}</td><td>{f(m.ask)}</td><td>{f(m.spreadPct, 0)}</td><td>{f(m.dayVolume, 0)}</td><td>{f(m.openInterest, 0)}</td><td>{f(m.volOi)}</td>
                        <td>{m.iv !== null ? f(m.iv * 100, 0) : "—"}</td><td>{f(m.delta)}</td><td>{f(m.gamma, 3)}</td><td>{f(m.theta, 3)}</td>
                        <td>{m.tradeLevel ? w15.trades : "—"}</td><td>{m.tradeLevel ? m.largeTrades15m : "—"}</td>
                        {m.tradeLevel || w15.buyVolume + w15.sellVolume > 0 ? (() => {
                          const est = m.tradeLevel ? "" : "~";
                          const tip = m.tradeLevel ? undefined : "تقديري: من موقع آخر سعر بين العرض والطلب في كل لقطة";
                          return <><td title={tip}>{est}{f(w15.buyVolume, 0)}</td><td title={tip}>{est}{f(w15.sellVolume, 0)}</td><td title={tip} className={w15.buyVolume >= w15.sellVolume ? "co-call" : "co-put"}>{est}{f(w15.buyVolume - w15.sellVolume, 0)}</td></>;
                        })() : <><td>—</td><td>—</td><td>—</td></>}
                        <td>{money(m.premiumFlow.total15m)}</td><td>{money(m.premiumFlow.perSecond60)}/s</td>
                        <td className={tone(r.whale.score)}>{r.whale.score}</td><td className={tone(r.early.score)}>{r.early.score}</td><td className={tone(r.acceleration.score)}>{r.acceleration.score}</td>
                        <td className={tone(r.quality.score)}>{r.quality.score}</td><td>{r.confirmation.available ? r.confirmation.score : "—"}</td><td className={tone(r.explosion.score)}>{r.explosion.score}</td>
                        <td className={r.trap.score >= 45 ? "co-bad" : ""}>{r.trap.score}</td><td>{r.dataConfidence.score}</td><td><span className="cor-state">{r.lifecycle}</span></td>
                      </tr>
                    );
                  })}
                  {!rows.length && <tr><td colSpan={34} className="cor-muted">لا توجد عقود مطابقة حالياً. هذا لا يعني عدم وجود نشاط — قد تكون الفلاتر ضيقة أو المحرك ما زال يبني خط الأساس.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
          {sel && <Detail row={sel} inCluster={footprintIds.has(sel.contract.id)} onClose={() => setSelected(null)} />}
        </>
      )}
      <p className="cor-foot">الدرجات تصنيف داخلي وليست احتمالات ربح. Ask-Side لا يعني فتح مركز. Premium Traded لا يعني New Money. OI بيانات نهاية اليوم السابق. أداة تحليل فقط — لا تُنفذ أوامر.</p>
    </section>
  );
}

function Detail({ row, inCluster, onClose }: { row: HunterRow; inCluster: boolean; onClose: () => void }) {
  const m = row.metrics;
  const io = integrateOpportunity(row, { inMultiStrikeCluster: inCluster, market: useOptionsHunterStore.getState().market });
  const { setup, reason } = buildOptionsSetup(row);
  return (
    <div className="cor-detail">
      <header><b>{contractLabel(row.contract)}</b><span className="cor-state">{row.lifecycle}</span><span className="cor-badge">{row.phase}</span>
        <span className="cor-badge">{row.lottery.cls}</span><span className={`cor-badge ${row.risk.level === "LOW" ? "" : "cor-badge-warn"}`}>RISK {row.risk.level}</span>
        <button type="button" className="cor-btn" onClick={onClose}>✕</button></header>
      <div className="cor-scores">
        <div><small>Whale</small><b className={tone(row.whale.score)}>{row.whale.score}</b><em>{whaleLabel(row.whale.score)}</em></div>
        <div><small>Early</small><b className={tone(row.early.score)}>{row.early.score}</b></div>
        <div><small>Acceleration</small><b>{row.acceleration.score}</b><em>{row.acceleration.flags.join(" · ") || "—"}</em></div>
        <div><small>Explosion</small><b>{row.explosion.score}</b><em>{explosionLabel(row.explosion.score)}</em></div>
        <div><small>Contract Quality</small><b className={tone(row.quality.score)}>{row.quality.score}</b></div>
        <div><small>Trap Risk</small><b className={row.trap.score >= 45 ? "co-bad" : ""}>{row.trap.score}</b><em>{row.trap.level}</em></div>
        <div><small>Underlying</small><b>{row.confirmation.score}</b><em>{row.confirmation.level}</em></div>
        <div><small>DATA CONFIDENCE</small><b>{row.dataConfidence.score}/100</b><em>{row.dataConfidence.label}</em></div>
      </div>
      <div className="cor-why">
        <div><h4>WHY THIS CONTRACT?</h4><ul>{row.explanation.positives.map((x) => <li key={x}>{x}</li>)}{!row.explanation.positives.length && <li className="cor-muted">لا توجد عوامل إيجابية قوية</li>}</ul></div>
        <div><h4>Negative Factors</h4><ul>{row.explanation.negatives.map((x) => <li key={x}>{x}</li>)}{row.dataConfidence.caps.map((x) => <li key={x}>{x}</li>)}</ul></div>
      </div>
      <p className="cor-muted">Integrated: {io.types.join(" · ") || "—"} · Score {io.score} (market-adjusted {io.marketAdjusted}) · Whale events: {m.whaleEvents.join(", ") || "—"} · Microburst {m.microburst.score}{m.microburst.bestWindowSec ? ` @${m.microburst.bestWindowSec}s` : ""}</p>
      <ContextLine row={row} />
      {setup ? (
        <div className="cor-setup">
          <h4>Options Setup (تحليل فقط)</h4>
          <p>{setup.right} {setup.strike} · {setup.expiration} · DTE {setup.dte} · Bid {setup.bid} / Ask {setup.ask} · Spread {f(setup.spreadPct, 0)}% · Δ {f(setup.delta)} · IV {setup.iv !== null ? f(setup.iv * 100, 0) + "%" : "—"}</p>
          <p>Entry Zone: <b>{setup.entryZone[0]} – {setup.entryZone[1]}</b> · Invalidation: <b>{setup.invalidation.premium}</b> ({setup.invalidation.note})</p>
          <p>Targets: {setup.targets.map((t) => `${t.label} ${t.premium} (+${t.gainPct}%)`).join(" · ")} · Risk/contract ${setup.riskPerContract} · Risk {setup.risk}</p>
          <Sizing riskPerContract={setup.riskPerContract} entry={(setup.entryZone[0] + setup.entryZone[1]) / 2} multiplier={row.contract.multiplier} />
          <p className="cor-muted">{setup.disclaimer}</p>
        </div>
      ) : <p className="cor-muted">Setup: {reason}</p>}
      <details><summary>Lifecycle transitions</summary><p className="cor-muted">{row.lastTransition ? `${row.lastTransition.from} → ${row.lastTransition.to} @ ${new Date(row.lastTransition.at).toLocaleTimeString("en-GB")}` : "—"} · in state since {new Date(row.lifecycleSince).toLocaleTimeString("en-GB")}</p></details>
    </div>
  );
}

function StrikesView() {
  const snap = useOptionsHunterStore((s) => s.snapshot);
  if (!snap?.footprints.length) return <p className="cor-muted">لا توجد بيانات Multi-Strike بعد (تحتاج نشاطاً حديثاً على عدة Strikes).</p>;
  return (
    <div className="cor-strikes">
      {snap.footprints.slice(0, 12).map((fp) => (
        <div key={`${fp.underlying}${fp.expiration}${fp.right}`} className="cor-fp">
          <header><b>{fp.underlying} {fp.right.toUpperCase()} {fp.expiration}</b><span className="cor-muted">{fp.patterns.join(" · ") || "—"}</span></header>
          <table className="cor-table"><thead><tr><th>Strike</th><th>Volume (15m)</th><th>Prior</th><th>Whale</th></tr></thead>
            <tbody>{fp.rows.filter((r) => r.volume > 0 || r.priorVolume > 0).map((r) => <tr key={r.strike} className={r.strike === fp.concentrationStrike ? "is-sel" : ""}><td>{r.strike}</td><td>{f(r.volume, 0)}</td><td>{f(r.priorVolume, 0)}</td><td>{r.whaleLevel}</td></tr>)}</tbody></table>
        </div>
      ))}
      {snap.expirations.slice(0, 6).map((e) => (
        <div key={`${e.underlying}${e.right}`} className="cor-fp">
          <header><b>{e.underlying} {e.right.toUpperCase()} — Expiration Clusters</b><span className="cor-muted">{e.patterns.join(" · ") || "—"}</span></header>
          <p className="cor-muted">{e.byExpiration.map((x) => `${x.expiration.slice(5)} (${x.kind}) ${f(x.volume, 0)}`).join(" · ")}</p>
        </div>
      ))}
    </div>
  );
}

function AlertsView() {
  const alerts = useOptionsHunterStore((s) => s.alerts);
  const clear = useOptionsHunterStore((s) => s.clearAlerts);
  if (!alerts.length) return <p className="cor-muted">لا توجد تنبيهات. التنبيهات تُرسل فقط عند تغير جوهري وبيانات حية.</p>;
  return (
    <div className="cor-alerts">
      <button type="button" className="cor-btn" onClick={clear}>مسح</button>
      {alerts.map((a) => (
        <article key={a.id} className={`cor-alert cor-alert-${a.type.replace(/\s+/g, "-").toLowerCase()}`}>
          <header><b>{a.test ? "[TEST] " : ""}{a.type}{a.escalation ? " ↑" : ""}</b><span>{new Date(a.timestamp).toLocaleTimeString("en-GB")}</span></header>
          <p>{a.label} · Premium {f(a.premium)} · DTE {a.dte} · State {a.state}</p>
          <p>Whale {a.whale} · Early {a.early} · Accel {a.acceleration} · Quality {a.quality} · Trap {a.trap} · {a.confirmation}</p>
          <p className="cor-muted">{a.activitySummary} · Source {a.dataSource} · Data Confidence {a.dataConfidence}</p>
          {a.triggerReasons.length > 0 && <ul>{a.triggerReasons.map((x) => <li key={x}>{x}</li>)}</ul>}
        </article>
      ))}
    </div>
  );
}

function LifecycleView({ rows, onSelect }: { rows: HunterRow[]; onSelect: (id: string) => void }) {
  const groups = new Map<string, HunterRow[]>();
  for (const r of rows) { if (!groups.has(r.lifecycle)) groups.set(r.lifecycle, []); groups.get(r.lifecycle)!.push(r); }
  const order = ["EARLY WHALE", "ACCELERATING", "CONFIRMED", "AWAKENING", "EXPLOSION", "EXTENDED", "WATCHING", "COOLING", "EXHAUSTION", "INVALIDATED", "DISCOVERED", "ARCHIVED"];
  return (
    <div className="cor-life">
      {order.filter((s) => groups.has(s)).map((s) => (
        <div key={s}><h4>{s} ({groups.get(s)!.length})</h4>
          <ul>{groups.get(s)!.slice(0, 15).map((r) => <li key={r.contract.id} onClick={() => onSelect(r.contract.id)}>{contractLabel(r.contract)} · E{r.early.score} W{r.whale.score} · {r.phase}</li>)}</ul></div>
      ))}
    </div>
  );
}

function MemoryView() {
  const o = useOptionsHunterStore((s) => s.outcomes);
  if (!o || !o.sampleSize) return <p className="cor-muted">لم تُسجل فرص بعد. يتم الحفظ تلقائياً عند اكتشاف نشاط غير طبيعي ببيانات حية، ثم تتبع النتائج (1m…4h، MFE، MAE، القمة).</p>;
  return (
    <div className="cor-memory">
      <p>Sample Size <b>{o.sampleSize}</b> · Period {o.dataPeriod.from ? new Date(o.dataPeriod.from).toLocaleDateString("en-CA") : "—"} → {o.dataPeriod.to ? new Date(o.dataPeriod.to).toLocaleDateString("en-CA") : "—"}</p>
      <p>Average MFE {f(o.averageMfePct, 1)}% · Average MAE {f(o.averageMaePct, 1)}% · Median Return {f(o.medianReturnPct, 1)}% · Median Time to Peak {f(o.medianTimeToPeakMin, 0)} min</p>
      <p>Hit Rate (MFE ≥ 100%): {o.hitRatePct === null ? "محجوب — عينة غير كافية" : `${f(o.hitRatePct, 1)}%`} · False Signal Rate: {o.falseSignalRatePct === null ? "—" : `${f(o.falseSignalRatePct, 1)}%`}</p>
      <p className="cor-muted">{o.note}</p>
      {useOptionsHunterStore.getState().testMode && <p className="cor-warn">هذه سجلات وضع الاختبار (Indicative) ومحفوظة منفصلة عن سجلات البيانات الحقيقية.</p>}
    </div>
  );
}

const STATE_AR: Record<string, string> = { NONE: "—", POTENTIAL: "محتمل", CONFIRMED: "مؤكد" };

function FlowStrip() {
  const flows = useOptionsHunterStore((s) => s.underlyingFlows);
  const watch = useOptionsHunterStore((s) => s.watchlist);
  if (!Object.keys(flows).length) return null;
  return (
    <div className="cor-flows" title="تدفق صفقات الأسهم الحي لكل رمز في القائمة (من الخادم)">
      <span className="cor-muted">تدفق الأسهم:</span>
      {watch.map((sym) => {
        const f = flows[sym];
        if (!f) return <span key={sym} className="cor-flow cor-flow-none">{sym} · لا صفقات</span>;
        const imb = Math.round(f.imbalance300 * 100);
        return (
          <span key={sym} className={`cor-flow ${imb >= 10 ? "cor-flow-buy" : imb <= -10 ? "cor-flow-sell" : ""}`}>
            <b>{sym}</b> {imb >= 0 ? "+" : ""}{imb}% (5m)
            {f.volumeMultiple > 0 ? ` · ${f.volumeMultiple.toFixed(1)}×` : ""}
            {f.accumulation !== "NONE" ? ` · تجميع ${STATE_AR[f.accumulation]}` : ""}
            {f.distribution !== "NONE" ? ` · تصريف ${STATE_AR[f.distribution]}` : ""}
            {f.coverage === "single-venue" ? " · IEX" : ""}
          </span>
        );
      })}
    </div>
  );
}

function ReportView() {
  const st = useOptionsHunterStore();
  const [date, setDate] = React.useState(nyTradingDate(Date.now()));
  const [msg, setMsg] = React.useState<string | null>(null);
  const [grouped, setGrouped] = React.useState(true);
  const [open, setOpen] = React.useState<string | null>(null);
  const r: DailyReport = st.buildReport(date);
  const bets = React.useMemo(() => groupBets(r.rows), [r.rows]);
  const pct = (v: number | null) => (v === null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(0)}%`);
  const download = () => {
    const blob = new Blob([reportToCsv(r)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `whale-hunter-report-${r.date}${r.test ? "-TEST" : ""}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div className="cor-report">
      <div className="cor-config">
        <label>التاريخ (نيويورك)<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <button type="button" className="cor-btn" onClick={download} disabled={!r.totalSignals}>تحميل CSV</button>
        {st.telegram.configured && <button type="button" className="cor-btn" onClick={async () => setMsg(await st.sendReport(date))}>إرسال لتيليجرام</button>}
        {r.test && <span className="cor-badge cor-badge-test">TEST</span>}
        {msg && <span className="cor-muted">{msg}</span>}
      </div>
      {!r.totalSignals ? <p className="cor-muted">لا توجد إشارات مسجلة لهذا اليوم. تُسجل الفرص تلقائياً أثناء عمل الماسح، وتُتابع نتائجها حتى 8 ساعات.</p> : (
        <>
          <div className="cor-scores">
            <div><small>إشارات</small><b>{r.totalSignals}</b></div>
            <div title="نفس السهم ونفس الاتجاه = رهان واحد"><small>رهانات مستقلة</small><b>{bets.length}</b></div>
            <div><small>وصلت +50%</small><b>{r.reached50}</b></div>
            <div><small>وصلت +100%</small><b className="co-hi">{r.reached100}</b></div>
            <div><small>وصلت +200%</small><b>{r.reached200}</b></div>
            <div><small>انهارت ≤ -50%</small><b className="co-bad">{r.collapsed}</b></div>
            <div><small>متوسط MFE</small><b>{pct(r.avgMfePct)}</b></div>
            <div><small>متوسط MAE</small><b>{pct(r.avgMaePct)}</b></div>
            <div><small>نسبة +100%</small><b>{r.hitRate100Pct === null ? "عينة صغيرة" : pct(r.hitRate100Pct)}</b></div>
          </div>
          {r.byEarly.length > 0 && <p className="cor-muted">{r.byEarly.map((b) => `${b.bucket}: ${b.count} إشارة · MFE ${pct(b.avgMfePct)} · +100%: ${b.reached100}`).join("  |  ")}</p>}
          <div className="cor-config">
            <label><input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} /> تجميع حسب الرهان (السهم + الاتجاه)</label>
            {bets.length < r.totalSignals && <span className="cor-muted">{r.totalSignals} إشارة = {bets.length} رهاناً فقط — العقود المتشابهة تتحرك معاً.</span>}
          </div>
          {grouped ? (
            <div className="cor-tablewrap">
              <table className="cor-table">
                <thead><tr><th>الرهان</th><th>عقود</th><th>أول إشارة (UTC)</th><th>أول عقد</th><th>MFE أول عقد</th><th>MFE الوسيط</th><th>أفضل MFE</th><th>وصلت +100%</th></tr></thead>
                <tbody>{bets.map((g) => (
                  <React.Fragment key={g.key}>
                    <tr onClick={() => setOpen(open === g.key ? null : g.key)} style={{ cursor: "pointer" }}>
                      <td><b>{g.underlying} {g.right === "C" ? "كول ▲" : g.right === "P" ? "بوت ▼" : ""}</b></td>
                      <td>{g.rows.length}</td>
                      <td>{new Date(g.first.discoveredAt).toISOString().slice(11, 16)}</td>
                      <td>{g.first.label}</td>
                      <td className={g.first.mfePct >= 100 ? "co-hi" : g.first.mfePct >= 50 ? "co-mid" : ""}>{pct(g.first.mfePct)}</td>
                      <td className={g.medianMfePct >= 100 ? "co-hi" : g.medianMfePct >= 50 ? "co-mid" : ""}>{pct(g.medianMfePct)}</td>
                      <td>{pct(g.bestMfePct)}</td>
                      <td>{g.reached100}/{g.rows.length}</td>
                    </tr>
                    {open === g.key && g.rows.map((x) => (
                      <tr key={x.contractId} className="cor-subrow"><td>↳ {x.label}</td><td></td><td>{new Date(x.discoveredAt).toISOString().slice(11, 16)}</td><td>{x.entry.toFixed(2)} → {x.peak.toFixed(2)}</td><td>{pct(x.mfePct)}</td><td>{pct(x.maePct)}</td><td>{x.quality}</td><td>{x.tracking ? "يُتابع" : ""}</td></tr>
                    ))}
                  </React.Fragment>
                ))}</tbody>
              </table>
            </div>
          ) : (
          <div className="cor-tablewrap">
            <table className="cor-table">
              <thead><tr><th>Contract</th><th>Time (UTC)</th><th>Entry</th><th>Peak</th><th>Last</th><th>MFE</th><th>MAE</th><th>To peak</th><th>Early</th><th>Whale</th><th>Quality</th><th>Trap</th><th>Prints</th><th></th></tr></thead>
              <tbody>{[...r.rows].sort((a, b) => b.mfePct - a.mfePct).map((x) => (
                <tr key={x.contractId}>
                  <td><b>{x.label}</b></td><td>{new Date(x.discoveredAt).toISOString().slice(11, 16)}</td><td>{x.entry.toFixed(2)}</td><td>{x.peak.toFixed(2)}</td><td>{x.last.toFixed(2)}</td>
                  <td className={x.mfePct >= 100 ? "co-hi" : x.mfePct >= 50 ? "co-mid" : ""}>{pct(x.mfePct)}</td><td className={x.maePct <= -50 ? "co-bad" : ""}>{pct(x.maePct)}</td>
                  <td>{x.mfePct > 0 ? `${Math.round(x.timeToPeakMin)}m` : "—"}</td><td>{x.early}</td><td>{x.whale}</td><td>{x.quality}</td><td>{x.trap}</td><td>{x.tradeLevel ? "✓" : "snap"}</td><td>{x.tracking ? "يُتابع" : ""}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          )}
          <p className="cor-muted">{r.note}</p>
        </>
      )}
    </div>
  );
}

function HotView({ onPick }: { onPick: (symbol: string) => void }) {
  const snap = useOptionsHunterStore((s) => s.snapshot);
  const flows = useOptionsHunterStore((s) => s.underlyingFlows);
  const heat = underlyingHeat(snap?.rows ?? [], flows);
  if (!heat.length) return <p className="cor-muted">لا توجد بيانات بعد — انتظر أول دورة مسح.</p>;
  const dirLabel = { bullish: "▲ صاعد (كول)", bearish: "▼ هابط (بوت)", mixed: "مختلط" } as const;
  return (
    <div>
      <p className="cor-muted">ترتيب الأسهم حسب «حرارة» نشاط الخيارات الآن: عقود غير طبيعية، سيطرة الكول أو البوت، نمو الحجم، وتأكيد تدفق السهم. اضغط على السهم لعرض عقوده.</p>
      <div className="cor-tablewrap">
        <table className="cor-table">
          <thead><tr><th>Symbol</th><th>Hunt</th><th>Direction</th><th>Unusual</th><th>Awake</th><th>Call Vol 15m</th><th>Put Vol 15m</th><th>Call Prem</th><th>Put Prem</th><th>Growth</th><th>Equity Flow</th><th>MTF</th><th>News</th><th>Earnings</th><th>Best Contract</th><th>Why</th></tr></thead>
          <tbody>{heat.map((h) => (
            <tr key={h.underlying} onClick={() => onPick(h.underlying)}>
              <td><b>{h.underlying}</b></td>
              <td className={tone(h.huntScore)}>{h.huntScore}</td>
              <td className={h.direction === "bullish" ? "co-call" : h.direction === "bearish" ? "co-put" : ""}>{dirLabel[h.direction]}</td>
              <td>{h.unusualContracts}</td><td>{h.awakeningContracts}</td>
              <td>{f(h.callVolume15m, 0)}</td><td>{f(h.putVolume15m, 0)}</td>
              <td>{money(h.callPremium15m)}</td><td>{money(h.putPremium15m)}</td>
              <td>{h.growth > 0 ? `${h.growth.toFixed(1)}×` : "—"}</td>
              <td className={h.equity?.aligned ? "co-hi" : ""}>{h.equity ? `${Math.round(h.equity.imbalance300 * 100)}% · ${h.equity.volumeMultiple.toFixed(1)}×${h.equity.aligned ? " ✓" : ""}` : "—"}</td>
              <td className={h.context.mtfBias === "BULLISH" ? "co-call" : h.context.mtfBias === "BEARISH" ? "co-put" : ""}>{h.context.mtfBias ? `${h.context.mtfBias === "BULLISH" ? "▲" : h.context.mtfBias === "BEARISH" ? "▼" : "•"} ${h.context.mtfAlignment ?? ""}%` : "—"}</td>
              <td className={h.context.newsRecent ? "co-lo" : ""}>{h.context.newsRecent === null ? "—" : h.context.newsRecent ? `${h.context.newsTone === "POSITIVE" ? "+" : h.context.newsTone === "NEGATIVE" ? "−" : "?"} ${h.context.newsAgeHours !== null ? `${h.context.newsAgeHours.toFixed(0)}h` : ""}` : "لا خبر"}</td>
              <td className={h.context.earningsInDays !== null && h.context.earningsInDays <= 14 ? "co-bad" : ""}>{h.context.earningsInDays === null ? "—" : h.context.earningsInDays < -0.5 ? "—" : `${Math.max(0, h.context.earningsInDays).toFixed(0)}d`}</td>
              <td>{h.best ? `${h.best.label} · E${h.best.early} W${h.best.whale}` : "—"}</td>
              <td className="cor-why-cell">{h.reasons.slice(0, 3).join(" · ")}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}

function ContextLine({ row }: { row: HunterRow }) {
  const u = row.metrics.underlying;
  if (!u) return null;
  const ev = earningsBeforeExpiry(row.metrics);
  const parts: string[] = [];
  if (u.mtf) parts.push(`MTF: ${u.mtf.bias} ${u.mtf.alignmentScore}% (${u.mtf.bullish}↑/${u.mtf.bearish}↓ من ${u.mtf.total})`);
  if (u.sector) parts.push(`القطاع ${u.sector.etf}${u.sector.rsVsSector !== null ? ` · قوة نسبية ${u.sector.rsVsSector >= 0 ? "+" : ""}${u.sector.rsVsSector.toFixed(1)}` : ""}`);
  if (u.catalyst) parts.push(u.catalyst.recent ? `خبر: ${u.catalyst.categoryAr ?? ""} ${u.catalyst.tone} ${u.catalyst.ageHours !== null ? `قبل ${u.catalyst.ageHours.toFixed(1)}س` : ""}` : "لا خبر حديث");
  if (u.earningsAt) parts.push(ev.before ? `⚠️ أرباح قبل الانتهاء (بعد ${Math.max(0, ev.daysUntil ?? 0).toFixed(1)} يوم)` : `أرباح ${new Date(u.earningsAt).toISOString().slice(0, 10)}`);
  if (!parts.length) return null;
  return <p className="cor-context">{parts.join(" · ")}{u.catalyst?.title ? <><br /><span className="cor-muted">{u.catalyst.title}</span></> : null}</p>;
}

function Sizing({ riskPerContract, entry, multiplier }: { riskPerContract: number; entry: number; multiplier: number }) {
  const equity = useRiskStore((s) => s.accountEquity);
  const riskPct = useRiskStore((s) => s.riskPerTradePct);
  const update = useRiskStore((s) => s.updateRisk);
  const budget = equity * (riskPct / 100);
  const contracts = riskPerContract > 0 ? Math.floor(budget / riskPerContract) : 0;
  return (
    <div className="cor-sizing">
      <label>رأس المال $<input type="number" value={equity} onChange={(e) => update({ accountEquity: Math.max(0, Number(e.target.value)) })} /></label>
      <label>مخاطرة %<input type="number" step="0.25" value={riskPct} onChange={(e) => update({ riskPerTradePct: Math.max(0, Number(e.target.value)) })} /></label>
      <span>الحد الأقصى: <b>{contracts}</b> عقد · التكلفة ≈ ${Math.round(contracts * entry * multiplier).toLocaleString("en-US")} · أقصى خسارة حتى الوقف ≈ ${Math.round(contracts * riskPerContract).toLocaleString("en-US")}</span>
      <span className="cor-muted">الخسارة قد تتجاوز الوقف (فجوات سعرية) وقد تصل إلى كامل قيمة العقد.</span>
    </div>
  );
}
