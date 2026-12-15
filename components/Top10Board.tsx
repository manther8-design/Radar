"use client";
/**
 * Daily Top-10 board: the analyst's ten strongest ideas of the day, each with
 * its reasoning (thesis, 7 checks, why this contract, risks, plan) and how the
 * contract has performed since it entered the list.
 */
import { riskToday } from "@/lib/options/risk";
import { nyTradingDate } from "@/lib/options/dailyReport";
import * as React from "react";
import { useTopBoardStore } from "@/lib/store/topBoardStore";
import { useOptionsHunterStore } from "@/lib/store/optionsHunterStore";
import { SESSION_LABEL, type OptionsSession } from "@/lib/options/session";
import { upcomingEvents } from "@/lib/options/catalysts";
import { OI_VERDICT_AR, type OiVerdict } from "@/lib/options/oiConfirm";
import { useLearnStore } from "@/lib/store/learnStore";
import { DEFAULT_DIVERSIFY, exposure, type DiversifyRules } from "@/lib/options/portfolio";
import { clusterLabel } from "@/lib/options/sectors";
import type { PaperTrade } from "@/lib/options/paperSim";
import { changePct, effective, maxGainPct, gainSinceGoPct, MIN_CONVICTION_TO_ENTER, REPLACE_MARGIN, type TopEntry } from "@/lib/options/topBoard";
import type { EntryState } from "@/lib/options/entrySignal";
import type { CheckStatus } from "@/lib/options/analyst";
import { ARM_DISTANCE_PCT } from "@/lib/options/entrySignal";
import { livePnl } from "@/lib/options/paperSim";
import { Ring, Spark, StopTargetBar, Progress, Dots } from "@/components/radar/Visuals";

const ICON: Record<CheckStatus, string> = { pass: "✓", warn: "!", fail: "✗", na: "·" };
const VERDICT: Record<TopEntry["verdict"], { t: string; c: string }> = {
  READY: { t: "جاهزة", c: "t10-ready" }, WATCH: { t: "مراقبة", c: "t10-watch" }, AVOID: { t: "تجنّب", c: "t10-avoid" },
};
const SIG: Record<EntryState, { t: string; c: string }> = {
  WAIT: { t: "انتظر", c: "t10-s-wait" }, ARMED: { t: "قريبة", c: "t10-s-armed" }, GO: { t: "ادخل", c: "t10-s-go" },
  MISSED: { t: "فاتت", c: "t10-s-missed" }, BLOCKED: { t: "ممنوع الآن", c: "t10-s-blocked" },
};
const ago = (ms: number) => (ms < 0 ? "" : ms < 60_000 ? `${Math.round(ms / 1000)}ث` : ms < 3_600_000 ? `${Math.round(ms / 60_000)}د` : `${Math.round(ms / 3_600_000)}س`);
type Filter = "all" | "go" | "armed" | "call" | "put";
const sign = (x: number | null, d = 0) => (x === null ? "—" : `${x >= 0 ? "+" : ""}${x.toFixed(d)}%`);
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" });

function Bar({ v }: { v: number }) {
  return <span className="t10-bar"><i style={{ width: `${Math.max(2, Math.min(100, v))}%` }} className={v >= 70 ? "hi" : v >= 55 ? "mid" : "lo"} /></span>;
}

function EntryCard({ e, rank, open, onToggle, now }: { e: TopEntry; rank: number; open: boolean; onToggle: () => void; now: number }) {
  const ch = changePct(e), mx = maxGainPct(e);
  const v = VERDICT[e.verdict];
  const trend = e.conviction - e.convictionAtAdd;
  return (
    <div id={`t10-${e.id}`} className={`t10-card${open ? " is-open" : ""}${e.signal?.state === "GO" ? " is-go" : ""}`}>
      <button type="button" className="t10-head" onClick={onToggle}>
        <span className="t10-rank">{rank}</span>
        <span className={`t10-sym ${e.right === "call" ? "co-call" : "co-put"}`}>{e.label}</span>
        <span className={`t10-verdict ${v.c}`}>{v.t}</span>
        <span className={`t10-sig ${e.signal ? SIG[e.signal.state].c : "t10-s-wait"}`} title={e.signal?.headline}>{e.signal ? SIG[e.signal.state].t : "…"}</span>
        <span className="t10-conv"><Bar v={effective(e)} /><b>{e.conviction}</b>{trend !== 0 ? <small className={trend > 0 ? "co-call" : "co-put"}>{trend > 0 ? "▲" : "▼"}{Math.abs(trend)}</small> : null}</span>
        <span className="t10-perf" title="أداء العقد منذ دخوله القائمة (منتصف العرض والطلب)">
          <span className={ch !== null && ch >= 0 ? "co-call" : "co-put"}>{sign(ch)}</span>
          <small>أعلى {sign(mx)}</small>
        </span>
        <span className="t10-time" title={`آخر تحديث للسعر ${hhmm(e.updatedAt)} NY`}>
          {e.lastMid !== null ? <b>{e.lastMid.toFixed(2)}</b> : "—"}<small>{e.lastMid !== null ? ` ${Math.round(e.lastMid * 100)}$` : ""}</small>
          <small className={now - e.updatedAt > 180_000 ? "t10-stale" : ""}>{ago(now - e.updatedAt)}</small>
        </span>
      </button>
      <div className="t10-thesis">{e.thesis}</div>
      {e.signal ? <div className={`t10-sigline ${SIG[e.signal.state].c}`}>{e.signal.state === "GO" ? "🚀 " : ""}{e.signal.headline}{e.goAt ? <small> · أول إشارة {hhmm(e.goAt)} عند {e.goAsk ?? "—"} → الآن {sign(gainSinceGoPct(e))}</small> : null}</div> : null}
      {open ? (
        <div className="t10-body">
          <div className="t10-col">
            <h4>كيف فكّر المحلل</h4>
            <ul className="t10-checks">
              {e.checks.map((k) => (
                <li key={k.key} className={`is-${k.status}`}>
                  <span className="t10-ic">{ICON[k.status]}</span>
                  <div><b>{k.title}</b> <small>{k.points}/{k.max}</small><p>{k.note}</p></div>
                </li>
              ))}
            </ul>
          </div>
          <div className="t10-col">
            {e.signal ? (
              <>
                <h4>إشارة الدخول</h4>
                <div className="t10-plan">
                  {e.signal.trigger ? <span>المستوى <b>{e.signal.trigger.text} {e.signal.trigger.level}</b>{e.signal.distancePct !== null ? ` (${e.signal.distancePct > 0 ? "باقي " + e.signal.distancePct.toFixed(2) + "%" : "تم"})` : ""}</span> : null}
                  {e.signal.invalidation ? <span>الإلغاء <b>{e.signal.invalidation.level}</b></span> : null}
                  {e.signal.maxEntry !== null ? <span>أقصى سعر للعقد <b>{e.signal.maxEntry}</b></span> : null}
                  {e.signal.stop !== null ? <span>وقف العقد <b>{e.signal.stop}</b></span> : null}
                  {e.signal.target !== null ? <span>هدف <b>{e.signal.target}</b></span> : null}
                  {e.signal.rr !== null ? <span>عائد/مخاطرة <b>{e.signal.rr}</b></span> : null}
                  <span>الحجم <b>{e.signal.contracts} عقد</b> · {e.signal.cost}$ (مخاطرة {e.signal.riskDollars}$)</span>
                </div>
                <ul className="t10-checks t10-conf">
                  {e.signal.confirmations.map((c) => (
                    <li key={c.key} className={c.ok === true ? "is-pass" : c.ok === false ? "is-fail" : "is-na"}><span className="t10-ic">{c.ok === true ? "✓" : c.ok === false ? "✗" : "·"}</span><div>{c.label}</div></li>
                  ))}
                </ul>
                {e.signal.fib ? (
                  <div className="t10-fib">
                    <b>📐 فيبوناتشي — موجة {e.signal.fib.dir === "down" ? "هابطة" : "صاعدة"} {e.signal.fib.dir === "down" ? e.signal.fib.high.toFixed(2) + " → " + e.signal.fib.low.toFixed(2) : e.signal.fib.low.toFixed(2) + " → " + e.signal.fib.high.toFixed(2)}</b>
                    <span>0.382 <b>{e.signal.fib.levels["0.382"].toFixed(2)}</b></span>
                    <span>0.5 <b>{e.signal.fib.levels["0.5"].toFixed(2)}</b></span>
                    <span>0.618 <b>{e.signal.fib.levels["0.618"].toFixed(2)}</b></span>
                    <span>0.786 <b>{e.signal.fib.levels["0.786"].toFixed(2)}</b></span>
                    <span>امتداد 1.272 <b>{e.signal.fib.ext1272.toFixed(2)}</b></span>
                    {e.signal.fibTargets?.length ? <span>أهداف السهم <b>{e.signal.fibTargets.join(" ← ")}</b></span> : null}
                  </div>
                ) : null}
                {e.signal.notes.map((n, i) => <p key={i} className="t10-note-s">{n}</p>)}
              </>
            ) : null}
            {e.whyThis.length ? (<><h4>لماذا هذا العقد؟</h4><ul className="t10-list">{e.whyThis.map((w, i) => <li key={i}>{w}</li>)}</ul></>) : null}
            {e.risks.length ? (<><h4>ماذا قد يفشل؟</h4><ul className="t10-list t10-risks">{e.risks.map((w, i) => <li key={i}>{w}</li>)}</ul></>) : null}
            {e.plan ? (
              <>
                <h4>الخطة (تحليل فقط)</h4>
                <div className="t10-plan">
                  <span>دخول <b>{e.plan.entryLo}–{e.plan.entryHi}</b></span>
                  <span>وقف <b>{e.plan.stop}</b></span>
                  <span>هدف 1 <b>{e.plan.t1}</b> (×2)</span>
                  <span>هدف 2 <b>{e.plan.t2}</b> (×3)</span>
                  <span>تعادل السهم <b>{e.plan.breakeven}</b></span>
                  {e.delta !== null ? <span>دلتا <b>{Math.abs(e.delta).toFixed(2)}</b>{e.iv !== null ? <> · IV <b>{(e.iv * 100).toFixed(0)}%</b></> : null}</span> : null}
                </div>
              </>
            ) : null}
            {e.oiVerdict || e.learned?.reasons.length ? (
              <>
                <h4>أدلة إضافية</h4>
                <ul className="t10-list">
                  {e.oiVerdict ? <li>تأكيد أمس: {OI_VERDICT_AR[e.oiVerdict as OiVerdict] ?? e.oiVerdict}</li> : null}
                  {e.learned?.reasons.map((r, i) => <li key={i}>من نتائج المحاكاة: {r}</li>)}
                </ul>
              </>
            ) : null}
            <div className="t10-meta">
              دخل القائمة {hhmm(e.addedAt)} NY بقوة {e.convictionAtAdd} · أعلى قوة {e.peakConviction} · سعر الدخول {e.entryMid ?? "—"} · الآن {e.lastMid ?? "—"}
              {e.upgradedFrom.length ? <> · رُقّي من {e.upgradedFrom.join("، ")}</> : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Live contract-mid history per board entry (client-side, for the sparklines). */
const MID_HIST = new Map<string, number[]>();
function midHistory(e: TopEntry): number[] {
  const h = MID_HIST.get(e.id) ?? (e.entryMid !== null ? [e.entryMid] : []);
  if (e.lastMid !== null && h[h.length - 1] !== e.lastMid) h.push(e.lastMid);
  if (h.length > 120) h.splice(0, h.length - 120);
  MID_HIST.set(e.id, h);
  return h;
}

function GoCard({ e, first, onPlan, now }: { e: TopEntry; first: boolean; onPlan: () => void; now: number }) {
  const s = e.signal!;
  const since = gainSinceGoPct(e);
  const hist = midHistory(e);
  const okTotal = s.confirmations.filter((c) => c.ok !== null).length || s.confirmations.length;
  return (
    <article className={`gd-go${first ? " is-first" : ""}`}>
      <header className="gd-go-head">
        <Ring value={effective(e)} />
        <div className="gd-go-id">
          <b className={`num ${e.right === "call" ? "co-call" : "co-put"}`}>{e.label}</b>
          <small>{e.right === "call" ? "كول · صعود" : "بوت · هبوط"}{e.goAt ? <> · إشارة <span className="num">{hhmm(e.goAt)}</span> NY</> : null}</small>
        </div>
        <div className="gd-go-px">
          <b className="num">{e.lastMid !== null ? e.lastMid.toFixed(2) : "—"}</b>
          <small className={`num ${since !== null && since < 0 ? "co-put" : "co-call"}`}>{since !== null ? sign(since, 1) : ""}</small>
          <small className={`num ${now - e.updatedAt > 180_000 ? "t10-stale" : ""}`}>{now ? ago(now - e.updatedAt) : ""}</small>
        </div>
      </header>
      <Spark data={hist} width={300} height={42} tone="gold" />
      <div className="gd-go-boxes">
        <div><small>أقصى دخول</small><b className="num">{s.maxEntry ?? "—"}</b></div>
        <div className="is-stop"><small>الوقف</small><b className="num">{s.stop ?? "—"}</b></div>
        <div className="is-target"><small>الهدف</small><b className="num">{s.target ?? "—"}</b></div>
      </div>
      <div className="gd-go-conf">
        <Dots ok={s.okCount} total={Math.max(okTotal, s.okCount)} />
        <small>{s.okCount}/{Math.max(okTotal, s.okCount)} تأكيدات{s.rr !== null ? <> · عائد/مخاطرة <b className="num">{s.rr}</b></> : null}</small>
      </div>
      <p className="gd-go-why">{s.headline}</p>
      <footer className="gd-go-foot">
        <button type="button" className="cor-btn cor-btn-gold" onClick={onPlan}>تفاصيل الخطة</button>
        <span><b className="num">{s.contracts}</b> عقد · <span className="num">{s.cost}$</span> <small>(مخاطرة <span className="num">{s.riskDollars}$</span>)</small></span>
      </footer>
    </article>
  );
}

function ArmedRow({ e, onPlan }: { e: TopEntry; onPlan: () => void }) {
  const s = e.signal!;
  const d = s.distancePct;
  const prog = d === null ? 0.5 : 1 - Math.max(0, d) / ARM_DISTANCE_PCT;
  return (
    <button type="button" className="gd-armed" onClick={onPlan}>
      <span className={`num gd-armed-sym ${e.right === "call" ? "co-call" : "co-put"}`}>{e.label}</span>
      <span className="gd-armed-lvl">{s.trigger ? <>{s.trigger.text} <b className="num">{s.trigger.level}</b></> : s.headline}</span>
      <Progress value={prog} />
      <small className="num">{d !== null ? (d > 0 ? `باقي ${d.toFixed(2)}%` : "عند المستوى") : "—"}</small>
      <small className="num gd-armed-conv">{e.conviction}</small>
    </button>
  );
}

function RiskLine({ trades }: { trades: PaperTrade[] }) {
  const risk = useLearnStore((s) => s.risk);
  const rt = riskToday(trades, nyTradingDate(Date.now()), risk, nyTradingDate);
  return (
    <div className="pp-risk" title="مدير المخاطر اليومي — يُضبط من صفحة الأداء">
      <div className="pp-riskbar"><span style={{ width: `${Math.min(100, Math.round(rt.usedPct * 100))}%` }} className={rt.usedPct >= 1 ? "full" : rt.usedPct >= 0.6 ? "warn" : ""} /></div>
      <small className="num">اليوم {rt.total >= 0 ? "+" : ""}{Math.round(rt.total)}$ / −{risk.dailyLossLimit}$ · رهانات {rt.openBets}/{risk.maxOpenBets}</small>
    </div>
  );
}

function PaperMini({ now }: { now: number }) {
  const trades: PaperTrade[] = useLearnStore((s) => s.trades);
  const open = trades.filter((t) => t.status === "OPEN" && (t.source ?? "go") === "go");
  return (
    <section className="gd-card">
      <h3>صفقات المحاكاة <small className="num">{open.length}</small></h3>
      <RiskLine trades={trades} />
      {open.length ? open.slice(0, 8).map((t) => {
        const pl = livePnl(t);
        return (
          <div key={t.id} className="gd-pt">
            <div className="gd-pt-top">
              <b className="num">{t.label}{(t.qty ?? 1) > 1 ? <small> ×{t.qty}</small> : null}</b>
              {t.features?.tape === "against" ? <small className="co-put" title="الاتجاه عكس حركة السوق العامة اليوم">⚠ عكس السوق</small> : null}
              <span className={`num ${pl && pl.pct < 0 ? "co-put" : "co-call"}`}>{pl ? sign(pl.pct) : "—"}<small>{pl ? ` ${pl.dollars >= 0 ? "+" : ""}${pl.dollars}$` : ""}</small></span>
            </div>
            <StopTargetBar p={pl ? pl.progress : null} />
            <small className="gd-pt-meta num">وقف {t.stop} · دخول {t.entry} · هدف {t.target}{now && now - t.lastAt > 180_000 ? " · ⚠ قديم" : ""}</small>
          </div>
        );
      }) : <p className="gd-muted">لا توجد صفقات مفتوحة. كل إشارة «ادخل» تُفتح هنا تلقائياً كصفقة محاكاة.</p>}
    </section>
  );
}

const TILE_CLUSTERS = ["index", "semis", "megatech", "software", "crypto", "ev", "fintech", "consumer"];

function SectorTiles({ byCluster }: { byCluster: Map<string, number> }) {
  const others = [...byCluster.entries()].filter(([c]) => !TILE_CLUSTERS.includes(c));
  return (
    <div className="gd-tiles">
      {TILE_CLUSTERS.map((c) => { const n = byCluster.get(c) ?? 0; return <span key={c} className={n ? "on" : ""}>{clusterLabel(c)}{n ? <b className="num">{n}</b> : null}</span>; })}
      {others.map(([c, n]) => <span key={c} className="on">{clusterLabel(c)}<b className="num">{n}</b></span>)}
    </div>
  );
}

export function Top10Board({ testMode }: { testMode: boolean }) {
  const board = useTopBoardStore((s) => s.board);
  const telegramOn = useTopBoardStore((s) => s.telegramOn);
  const setTelegram = useTopBoardStore((s) => s.setTelegram);
  const riskDollars = useTopBoardStore((s) => s.riskDollars);
  const setRiskDollars = useTopBoardStore((s) => s.setRiskDollars);
  const [open, setOpen] = React.useState<string | null>(null);
  const topN = useTopBoardStore((s) => s.topN);
  const setTopN = useTopBoardStore((s) => s.setTopN);
  const maxPremium = useTopBoardStore((s) => s.maxPremium);
  const setMaxPremium = useTopBoardStore((s) => s.setMaxPremium);
  const scanMax = useOptionsHunterStore((s) => s.premiumMax);
  const session: OptionsSession = useOptionsHunterStore((s) => s.session);
  const [priceText, setPriceText] = React.useState("");
  React.useEffect(() => { setPriceText(String(maxPremium)); }, [maxPremium]);
  const [filter, setFilter] = React.useState<Filter>("all");
  const divOverrides: Partial<DiversifyRules> = useTopBoardStore((s) => s.diversify);
  const setDiversify = useTopBoardStore((s) => s.setDiversify);
  const rules: DiversifyRules = { ...DEFAULT_DIVERSIFY(riskDollars), ...divOverrides };
  const trades: PaperTrade[] = useLearnStore((s) => s.trades);
  const book = trades.filter((t) => t.status === "OPEN" && (t.source ?? "go") === "go").map((t) => ({ underlying: t.features.underlying, right: t.features.right, risk: riskDollars }));
  const exp = exposure(book);
  const [showDiv, setShowDiv] = React.useState(false);
  const [now, setNow] = React.useState(0);
  React.useEffect(() => { setNow(Date.now()); const id = setInterval(() => setNow(Date.now()), 5_000); return () => clearInterval(id); }, []);
  const [showOut, setShowOut] = React.useState(false);
  const [showArchive, setShowArchive] = React.useState(false);
  const all = board.entries;
  const entries = all.filter((e) => filter === "all" ? true : filter === "go" ? e.signal?.state === "GO" : filter === "armed" ? e.signal?.state === "ARMED" : e.right === filter);
  const counts = { go: all.filter((e) => e.signal?.state === "GO").length, armed: all.filter((e) => e.signal?.state === "ARMED").length, call: all.filter((e) => e.right === "call").length, put: all.filter((e) => e.right === "put").length };
  const avgCh = (() => {
    const xs = entries.map(changePct).filter((x): x is number => x !== null);
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  })();

  const goList = all.filter((e) => e.signal?.state === "GO");
  const armedList = all.filter((e) => e.signal?.state === "ARMED").sort((a, b) => (a.signal?.distancePct ?? 9) - (b.signal?.distancePct ?? 9));
  const showPlan = (id: string) => {
    setFilter("all"); setOpen(id);
    requestAnimationFrame(() => document.getElementById(`t10-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const nyDay = now ? new Date(now).toLocaleDateString("en-CA", { timeZone: "America/New_York" }) : "";
  const events = nyDay ? upcomingEvents(nyDay, 7) : [];
  const soon = events.filter((e) => e.date <= (nyDay ? new Date(new Date(`${nyDay}T12:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10) : ""));

  return (
    <div className="t10">
      <div className="gd-layout">
        <div className="gd-main">
          <section className="gd-sec">
            <h2 className="gd-h">
              <span className="gd-h-dot" aria-hidden />ادخل الآن
              <small className="num">{goList.length}</small>
              <span className="gd-h-sub">{SESSION_LABEL[session]} · {board.date || "—"}</span>
            </h2>
            {goList.length ? (
              <div className="gd-go-grid">
                {goList.map((e, i) => <GoCard key={e.id} e={e} first={i === 0} now={now} onPlan={() => showPlan(e.id)} />)}
              </div>
            ) : (
              <div className="gd-calm">
                <span className="gd-calm-ic" aria-hidden>◎</span>
                <div><b>لا توجد إشارة دخول الآن</b><small>المحلل يراقب {all.length} فرصة. «ادخل» تظهر فقط عند كسر مستوى الدخول مع 4 تأكيدات وعائد/مخاطرة 1.6+.</small></div>
              </div>
            )}
          </section>

          {armedList.length ? (
            <section className="gd-sec">
              <h2 className="gd-h">قريبة من الدخول <small className="num">{armedList.length}</small><span className="gd-h-sub">الشريط يمتلئ كلما اقترب السهم من مستوى الدخول</span></h2>
              <div className="gd-armed-list">{armedList.slice(0, 8).map((e) => <ArmedRow key={e.id} e={e} onPlan={() => showPlan(e.id)} />)}</div>
            </section>
          ) : null}

          <section className="gd-sec gd-board">
            <div className="t10-top">
              <div>
                <h2 className="gd-h">كل الفرص <small className="num">{all.length}/{topN}</small></h2>
                <details className="t10-help-d">
                  <summary>كيف يختار المحلل؟</summary>
                  <p className="t10-help">
                    المحلل يفحص كل عقد بسبعة أسئلة (مال جديد؟ شراء أم بيع؟ السهم يؤكد؟ قابل للتداول؟ الحركة واقعية؟ التوقيت؟ المخاطر؟)،
                    ويختار أفضل العقود بسعر لا يزيد عن ${maxPremium} ({Math.round(maxPremium * 100)}$ للعقد). تدخل الفرصة بقوة {MIN_CONVICTION_TO_ENTER}+، وتستبدل الأضعف فقط إذا تفوقت عليه بـ {REPLACE_MARGIN} نقاط.
                    «ادخل» تظهر فقط عندما يكسر السهم مستوى الدخول مع 4 من 5 تأكيدات وعائد/مخاطرة 1.6+.
                  </p>
                </details>
              </div>
              <div className="t10-actions">
                {avgCh !== null ? <span className="t10-avg" title="متوسط أداء العقود منذ دخولها">متوسط الأداء <b className={`num ${avgCh >= 0 ? "co-call" : "co-put"}`}>{sign(avgCh, 1)}</b></span> : null}
                <label>عدد الفرص<select value={topN} onChange={(e) => setTopN(Number(e.target.value))}>{[10, 20, 30, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
                <label title="أقصى سعر للعقد (للسهم الواحد) — العقد = السعر × 100">أقصى سعر $<input className="t10-risk" type="number" min={0.05} step={0.05} value={priceText} onChange={(e) => setPriceText(e.target.value)} onBlur={() => setMaxPremium(Number(priceText))} onKeyDown={(e) => { if (e.key === "Enter") setMaxPremium(Number(priceText)); }} /> <small className="num">= {Math.round(maxPremium * 100)}$/عقد</small></label>
                <label title="المبلغ الذي تقبل خسارته في الصفقة الواحدة — يُحسب منه عدد العقود">مخاطرة الصفقة $<input className="t10-risk" type="number" min={10} step={10} value={riskDollars} onChange={(e) => setRiskDollars(Number(e.target.value))} /></label>
                <label className="t10-switch"><input type="checkbox" checked={telegramOn} onChange={(e) => setTelegram(e.target.checked)} /> Telegram</label>
              </div>
            </div>
            {scanMax * 1.5 < maxPremium ? <div className="t10-note">نطاق سعر الماسح (حتى ${scanMax}) أضيق من أقصى سعر للقائمة (${maxPremium}) — وسّع «نطاق السعر» من الإعدادات ليرى عقوداً حتى ${maxPremium}.</div> : null}
            <div className="t10-filters">
              {([["all", `الكل ${all.length}`], ["go", `ادخل ${counts.go}`], ["armed", `قريبة ${counts.armed}`], ["call", `كول ${counts.call}`], ["put", `بوت ${counts.put}`]] as Array<[Filter, string]>).map(([k, l]) => (
                <button key={k} type="button" className={filter === k ? "is-on" : ""} onClick={() => setFilter(k)}>{l}</button>
              ))}
            </div>
            {testMode ? <div className="t10-note">البيانات الحالية TEST (متأخرة/تقديرية) — القائمة تُبنى من البيانات الحية فقط.</div> : null}
            {entries.length === 0 ? (
              <div className="t10-empty">لا توجد فرص بقوة {MIN_CONVICTION_TO_ENTER}+ بعد. القائمة تُبنى أثناء جلسة السوق (9:30–16:00 نيويورك) وتُحفظ طوال اليوم.</div>
            ) : (
              <div className="t10-list-wrap">
                {entries.map((e) => <EntryCard key={e.id} e={e} now={now} rank={all.indexOf(e) + 1} open={open === e.id} onToggle={() => setOpen(open === e.id ? null : e.id)} />)}
              </div>
            )}
            <div className="t10-foot">
              <button type="button" onClick={() => setShowOut((x) => !x)}>خرجت من القائمة اليوم ({board.removed.length})</button>
              <button type="button" onClick={() => setShowArchive((x) => !x)}>الأيام السابقة ({board.archive.length})</button>
            </div>
            {showOut ? (
              <ul className="t10-out">
                {board.removed.map((r, i) => (
                  <li key={i}><b>{r.entry.label}</b> <small>{hhmm(r.removedAt)}</small> — {r.reason} · أداؤها حتى خروجها {sign(changePct(r.entry))} (أعلى {sign(maxGainPct(r.entry))})</li>
                ))}
                {!board.removed.length ? <li>لا شيء بعد.</li> : null}
              </ul>
            ) : null}
            {showArchive ? (
              <div className="t10-archive">
                {board.archive.map((d) => (
                  <div key={d.date}>
                    <b>{d.date}</b>
                    <ul>{d.entries.map((e, i) => <li key={i}>{e.label} · قوة {e.convictionAtAdd}→{e.peakConviction} · آخر {sign(changePct(e))} · أعلى {sign(maxGainPct(e))}</li>)}</ul>
                  </div>
                ))}
                {!board.archive.length ? <p>لا يوجد أرشيف بعد.</p> : null}
              </div>
            ) : null}
          </section>
        </div>

        <aside className="gd-aside">
          <PaperMini now={now} />

          <section className="gd-card">
            <h3>التنويع <small className="num">{exp.total}/{rules.maxOpen}</small></h3>
            <div className="gd-kpis">
              <span><small>كول</small><b className="num co-call">{exp.calls}</b></span>
              <span><small>بوت</small><b className="num co-put">{exp.puts}</b></span>
              <span><small>المخاطرة</small><b className="num">{Math.round(exp.risk)}$<small>/{Math.round(rules.maxOpenRisk)}$</small></b></span>
            </div>
            <SectorTiles byCluster={exp.byCluster} />
            <button type="button" className="rg-toggle" onClick={() => setShowDiv((x) => !x)}>⚙ حدود التنويع {showDiv ? "▾" : "▸"}</button>
            {showDiv ? (
              <div className="t10-div-set">
                <label>لكل سهم<input type="number" min={1} max={5} value={rules.maxPerUnderlying} onChange={(e) => setDiversify({ maxPerUnderlying: Math.max(1, Number(e.target.value) || 1) })} /></label>
                <label>لكل قطاع<input type="number" min={1} max={10} value={rules.maxPerCluster} onChange={(e) => setDiversify({ maxPerCluster: Math.max(1, Number(e.target.value) || 1) })} /></label>
                <label>أقصى مراكز<input type="number" min={1} max={50} value={rules.maxOpen} onChange={(e) => setDiversify({ maxOpen: Math.max(1, Number(e.target.value) || 1) })} /></label>
                <label>أقصى نسبة لاتجاه واحد %<input type="number" min={50} max={100} step={5} value={Math.round(rules.maxSameDirection * 100)} onChange={(e) => setDiversify({ maxSameDirection: Math.min(1, Math.max(0.5, (Number(e.target.value) || 75) / 100)) })} /></label>
                <label>أقصى مخاطرة مفتوحة $<input type="number" min={50} step={50} value={Math.round(rules.maxOpenRisk)} onChange={(e) => setDiversify({ maxOpenRisk: Math.max(50, Number(e.target.value) || 600) })} /></label>
                <small>إشارة «ادخل» الجديدة تُمنع إذا خالفت أي حد، وتُختار الأقوى أولاً. القطاعات المترابطة تُحسب معاً لأنها تنعكس معاً. في يوم الاتجاه العام يُسمح بـ 15% إضافية لنفس الاتجاه.</small>
              </div>
            ) : null}
          </section>

          <section className="gd-card">
            <h3>مواعيد مؤثرة</h3>
            {events.length ? (
              <ul className="gd-events">
                {events.slice(0, 4).map((ev) => (
                  <li key={ev.date + ev.kind} className={soon.includes(ev) ? "is-soon" : ""}>
                    <span className="num">{ev.date === nyDay ? "اليوم" : ev.date.slice(5)}</span>
                    <b>{ev.label}</b>
                  </li>
                ))}
              </ul>
            ) : <p className="gd-muted">لا توجد قرارات فائدة أو بيانات تضخم خلال 7 أيام.</p>}
            <small className="gd-muted">الدخول يتوقف تلقائياً قبل الإعلان بـ 15 دقيقة وبعده بـ 20 دقيقة.</small>
          </section>
        </aside>
      </div>
      <p className="t10-disc">تحليل آلي للنشاط فقط — ليس توصية بالشراء أو البيع. العقود الرخيصة قد تخسر كامل قيمتها.</p>
    </div>
  );
}
