"use client";
/**
 * Honest scorecard: every GO signal is paper-traded (fill at ask, exit at bid,
 * stop / target / time). Stats by hour, symbol, conviction, day type, session;
 * what the learner changed; next-day OI confirmations.
 */
import * as React from "react";
import { useLearnStore } from "@/lib/store/learnStore";
import { paperStats, returnPct, livePnl, type BucketStat } from "@/lib/options/paperSim";
import { MIN_TOTAL, FEATURE_AR, VALUE_AR, BLOCK_MIN, type LearnedModel } from "@/lib/options/learning";
import { tuneAll, describeExit, BUCKET_AR, MIN_TUNE_TRADES, compareExitPolicies, exitParamsFor, type ExitParams } from "@/lib/options/tuning";
import { abStats, AB_LABEL } from "@/lib/options/paperSim";
import { riskToday, type RiskSettings } from "@/lib/options/risk";
import { nyTradingDate } from "@/lib/options/dailyReport";
import type { JournalEntry } from "@/lib/store/learnStore";
import { buildExport, tradesCsv, downloadText } from "@/lib/options/exportPerformance";
import { useTopBoardStore } from "@/lib/store/topBoardStore";
import { useOptionsHunterStore } from "@/lib/store/optionsHunterStore";
import pkg from "@/package.json";
import type { PaperTrade } from "@/lib/options/paperSim";
import type { OiWatch } from "@/lib/options/oiConfirm";
import { OI_VERDICT_AR } from "@/lib/options/oiConfirm";

const STOPS_TEXT = "80 تركيبة (وقف × هدف × وقت خروج)";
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
  const exitParams: Record<string, ExitParams> = useLearnStore((s) => s.exitParams);
  const applyExit = useLearnStore((s) => s.applyExit);
  const clearExit = useLearnStore((s) => s.clearExit);
  const autoBlock: boolean = useLearnStore((s) => s.autoBlock);
  const setAutoBlock = useLearnStore((s) => s.setAutoBlock);
  const journal: JournalEntry[] = useLearnStore((s) => s.journal);
  const st = React.useMemo(() => paperStats(trades), [trades]);
  const doExport = (kind: "json" | "csv") => {
    const now = Date.now();
    const day = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    if (kind === "csv") { downloadText(`sof-trades-${day}.csv`, tradesCsv(trades), "text/csv;charset=utf-8"); return; }
    const tb = useTopBoardStore.getState(), hs = useOptionsHunterStore.getState();
    const data = buildExport({
      appVersion: (pkg as { version?: string }).version ?? "", trades, oiWatch, model, exitParams, journal, now,
      boardArchive: { today: tb.board.date, entries: tb.board.entries.length, archive: tb.board.archive },
      settings: { topN: tb.topN, maxPremium: tb.maxPremium, riskDollars: tb.riskDollars, diversify: tb.diversify, autoBlock, watchlist: hs.watchlist, premiumRange: [hs.premiumMin, hs.premiumMax], dte: [hs.dteMin, hs.dteMax], mode: hs.mode },
    });
    downloadText(`sof-performance-${day}.json`, JSON.stringify(data), "application/json");
  };
  const boardSt = React.useMemo(() => paperStats(trades.filter((t) => t.source === "board").map((t) => ({ ...t, source: "go" as const }))), [trades]);
  const tuning = React.useMemo(() => tuneAll(trades, exitParams), [trades, exitParams]);
  const policies = React.useMemo(() => compareExitPolicies(trades.filter((t) => (t.source ?? "go") === "go"), (t) => {
    const dte = t.features?.dteBucket === "0-2" ? 1 : t.features?.dteBucket === "3-7" ? 5 : 14;
    return exitParamsFor(exitParams, t.features?.dteBucket ?? "3-7", t.features?.premiumBucket ?? "<0.5", dte);
  }), [trades, exitParams]);
  const ab = React.useMemo(() => abStats(trades), [trades]);
  const risk: RiskSettings = useLearnStore((s) => s.risk);
  const setRisk = useLearnStore((s) => s.setRisk);
  const rt = riskToday(trades, nyTradingDate(Date.now()), risk, nyTradingDate);
  const withPaths = trades.filter((t) => (t.source ?? "go") === "go" && t.status !== "OPEN" && (t.path?.length ?? 0) >= 3).length;
  const goTrades = trades.filter((t) => (t.source ?? "go") === "go");
  const open = goTrades.filter((t) => t.status === "OPEN");
  const recent = goTrades.filter((t) => t.status !== "OPEN").slice(0, 30);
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
        <div title="الصفقات على نفس السهم ونفس الاتجاه في نفس اليوم تُحسب رهاناً واحداً — هذا هو الرقم الصادق"><small>رهانات مستقلة · نجاح</small><b className={st.bets.winRate >= 0.5 ? "co-call" : "co-put"}>{st.bets.n ? `${st.bets.n} · ${Math.round(st.bets.winRate * 100)}%` : "—"}</b></div>
        <div><small>معامل الربح</small><b>{st.profitFactor !== null ? st.profitFactor.toFixed(2) : "—"}</b></div>
        <div><small>تأكيد OI (فتح مراكز)</small><b>{oiShare !== null ? Math.round(oiShare * 100) + "%" : "—"}</b></div>
      </div>
      {st.closed > 0 && st.bets.n < 30 ? <div className="t10-note">⚠ العينة صغيرة ({st.closed} صفقة = {st.bets.n} رهاناً مستقلاً فقط) — نسبة نجاح {Math.round(st.bets.winRate * 100)}% الآن قد تكون حظاً. الأرقام تصبح ذات معنى بعد 30 رهاناً مستقلاً على الأقل، ويُفضّل 100.</div> : null}
      {st.closed >= 5 && st.bets.n <= st.closed / 2 ? <div className="t10-note">ℹ أغلب الصفقات مكررة على نفس الرهان (نفس السهم والاتجاه واليوم). نسبة نجاح الصفقات {Math.round(st.winRate * 100)}% تبالغ — اعتمد نسبة الرهانات المستقلة {Math.round(st.bets.winRate * 100)}%.</div> : null}
      <div className="pp-export">
        <button type="button" className="cor-btn" onClick={() => doExport("json")} disabled={!trades.length}>⬇️ تصدير للمراجعة (JSON)</button>
        <button type="button" className="cor-btn" onClick={() => doExport("csv")} disabled={!trades.length}>⬇️ الصفقات (Excel/CSV)</button>
        <label className="cor-btn" title="استرجاع صفقات من ملف تصدير سابق (sof-performance-….json) أو من نسخة احتياطية في data/backups — يُدمج مع الموجود ولا يحذف شيئاً">
          ⬆️ استيراد / استرجاع
          <input type="file" accept="application/json,.json" style={{ display: "none" }} onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            try {
              const r = useLearnStore.getState().importExport(JSON.parse(await f.text()));
              alert(r.error ? `تعذّر الاستيراد: ${r.error}` : `تم الاسترجاع: ${r.added} صفقة جديدة، ${r.updated} محدّثة — الإجمالي الآن ${r.total}`);
            } catch { alert("الملف ليس JSON صالحاً"); }
          }} />
        </label>
        <small>ملف JSON يحتوي كل الصفقات ومساراتها والتعلّم والإعدادات — أرسله لـ Claude لمراجعة الأداء.</small>
      </div>
      <p className="pp-help">
        كل إشارة «ادخل» تُشترى افتراضياً بسعر الطلب وتُباع بسعر العرض عند الوقف أو الهدف أو بعد 3 أيام تداول / قبل الانتهاء بيوم.
        {model.ready ? " التعلّم مفعّل: الأوزان تتعدل تلقائياً حسب النتائج (حتى ±10 نقاط)." : ` التعلّم يبدأ بعد ${MIN_TOTAL} صفقة مغلقة (الآن ${model.total}).`}
      </p>

      {model.ready ? (
        <div className="pp-learn">
          <h4>ماذا تعلّم الرادار</h4>
          <ul>
            {Object.entries(model.lifts).flatMap(([f, m]: [string, Record<string, { lift: number; n: number }>]) => Object.entries(m).filter(([, v]) => Math.abs(v.lift) >= 0.05).map(([k, v]) => (
              <li key={f + k} className={v.lift > 0 ? "co-call" : "co-put"}>{FEATURE_AR[f] ?? f} «{VALUE_AR(k)}»: {v.lift > 0 ? "+" : ""}{Math.round(v.lift * 100)} نقطة نجاح ({v.n} صفقة)</li>
            )))}
          </ul>
          <h4>معايرة القوة (نسبة النجاح الفعلية)</h4>
          <div className="pp-cal">{(Object.entries(model.calibration) as Array<[string, { n: number; winRate: number }]>).sort((a, b) => b[0].localeCompare(a[0])).map(([b, c]) => <span key={b}>قوة {b}: <b>{Math.round(c.winRate * 100)}%</b> <small>({c.n})</small></span>)}</div>
        </div>
      ) : null}

      <div className="pp-sec">
        <h4>هل إشارة «ادخل» تضيف قيمة؟</h4>
        <p className="pp-help">مقارنة صفقات الإشارة مع الدخول الآلي في كل فرصة لحظة دخولها القائمة (بدون انتظار إشارة).</p>
        <div className="pp-cmp">
          <span>بإشارة «ادخل»: <b>{st.closed}</b> صفقة · نجاح <b>{st.closed ? Math.round(st.winRate * 100) + "%" : "—"}</b> · متوسط <b>{st.closed ? pct(st.avgReturn, 1) : "—"}</b></span>
          <span>كل فرص القائمة: <b>{boardSt.closed}</b> صفقة · نجاح <b>{boardSt.closed ? Math.round(boardSt.winRate * 100) + "%" : "—"}</b> · متوسط <b>{boardSt.closed ? pct(boardSt.avgReturn, 1) : "—"}</b></span>
          {st.closed >= 15 && boardSt.closed >= 15 ? <b className={st.avgReturn > boardSt.avgReturn ? "co-call" : "co-put"}>{st.avgReturn > boardSt.avgReturn ? `الإشارة تضيف ${pct(st.avgReturn - boardSt.avgReturn, 1)} للصفقة` : "الإشارة لا تضيف قيمة حتى الآن — قد تكون شروطها متشددة"}</b> : <small>المقارنة تصبح مفيدة بعد 15 صفقة في كل جهة</small>}
        </div>
      </div>

      <div className="pp-sec">
        <h4>ضبط الوقف والهدف من الواقع</h4>
        <p className="pp-help">كل صفقة تحفظ مسار سعرها حتى بعد الخروج (4 أيام)، فيُعاد تشغيل {STOPS_TEXT} على ما حدث فعلاً. يظهر الاقتراح بعد {MIN_TUNE_TRADES} صفقة بمسار (الآن {withPaths}) وإذا حسّن متوسط العائد {"≥"} 5 نقاط.</p>
        {tuning.length ? (
          <table className="pp-t2"><thead><tr><th>الفئة</th><th>صفقات</th><th>الحالي</th><th>الأفضل</th><th>الفرق</th><th></th></tr></thead><tbody>
            {tuning.map((r) => (
              <tr key={r.bucket}>
                <td>{BUCKET_AR(r.bucket)}</td><td>{r.n}</td>
                <td>{describeExit(r.current.params)}<br /><small>متوسط {pct(r.current.expectancy, 1)} · نجاح {Math.round(r.current.winRate * 100)}%</small></td>
                <td>{describeExit(r.best.params)}<br /><small>متوسط {pct(r.best.expectancy, 1)} · نجاح {Math.round(r.best.winRate * 100)}%</small></td>
                <td className={r.gain > 0 ? "co-call" : ""}>{r.gain > 0 ? pct(r.gain, 1) : "—"}</td>
                <td>{r.suggest ? <button type="button" className="cor-btn" onClick={() => applyExit(r.bucket, r.best.params)}>طبّق</button> : exitParams[r.bucket] ? <button type="button" className="cor-btn" onClick={() => clearExit(r.bucket)}>افتراضي</button> : <small>لا تغيير</small>}</td>
              </tr>
            ))}
          </tbody></table>
        ) : <small className="pp-help">لا توجد بيانات كافية بعد.</small>}
        {Object.keys(exitParams).length ? <div className="pp-cal">{Object.entries(exitParams).map(([k, p]) => <span key={k}>مطبّق — {BUCKET_AR(k)}: <b>{describeExit(p)}</b> <button type="button" className="rg-toggle" onClick={() => clearExit(k)}>إلغاء</button></span>)}</div> : null}
      </div>

      <div className="pp-sec">
        <h4>مقارنة طرق الخروج على نفس الصفقات</h4>
        <p className="pp-help">نفس صفقات «ادخل» بمسار سعرها الحقيقي، مع حساب ماذا كان سيحدث بكل طريقة خروج. الأعلى متوسطاً مع عينة كافية (30 أو أكثر) هو المرشّح.</p>
        {policies[0]?.n ? (
          <table className="pp-t2"><thead><tr><th>طريقة الخروج</th><th>صفقات</th><th>متوسط العائد</th><th>نسبة النجاح</th></tr></thead><tbody>
            {[...policies].sort((a, b) => b.expectancy - a.expectancy).map((r) => (
              <tr key={r.key}><td>{r.label}</td><td>{r.n}</td><td className={r.expectancy >= 0 ? "co-call" : "co-put"}>{pct(r.expectancy, 1)}</td><td>{Math.round(r.winRate * 100)}%</td></tr>
            ))}
          </tbody></table>
        ) : <small className="pp-help">لا توجد صفقات مغلقة بمسار سعر بعد.</small>}
      </div>

      <div className="pp-sec">
        <h4>اختبار A/B: أي عقد أفضل لنفس الإشارة؟</h4>
        <p className="pp-help">مع كل صفقة «ادخل» تُفتح في الخلفية صفقات ظل على عقود بديلة لنفس السهم والاتجاه والانتهاء: عند السعر، وقريب، ورخيص بعيد، بنفس نسب الوقف والهدف. لا تدخل في إحصاءات «ادخل» ولا في التعلّم. «مقابل الكاشف» = متوسط الفرق على نفس الإشارات.</p>
        {ab.some((r) => r.n) ? (
          <table className="pp-t2"><thead><tr><th>العقد</th><th>صفقات</th><th>نجاح</th><th>متوسط العائد</th><th>مقابل الكاشف</th></tr></thead><tbody>
            {ab.map((r) => (
              <tr key={r.variant}><td>{AB_LABEL[r.variant]}</td><td>{r.n}</td><td>{r.n ? Math.round(r.winRate * 100) + "%" : "—"}</td>
                <td className={r.avgReturn >= 0 ? "co-call" : "co-put"}>{r.n ? pct(r.avgReturn, 1) : "—"}</td>
                <td className={(r.vsHunter ?? 0) >= 0 ? "co-call" : "co-put"}>{r.vsHunter === null ? "—" : `${pct(r.vsHunter, 1)} (${r.pairs})`}</td></tr>
            ))}
          </tbody></table>
        ) : <small className="pp-help">تبدأ المقارنة مع أول صفقة «ادخل» بعد هذا التحديث. القرار بعد 30 إشارة على الأقل.</small>}
      </div>

      <div className="pp-sec">
        <h4>مدير المخاطر اليومي</h4>
        <div className="pp-risk">
          <div className="pp-riskbar"><span style={{ width: `${Math.min(100, Math.round(rt.usedPct * 100))}%` }} className={rt.usedPct >= 1 ? "full" : rt.usedPct >= 0.6 ? "warn" : ""} /></div>
          <small>اليوم: <b className={rt.total >= 0 ? "co-call" : "co-put"}>{rt.total >= 0 ? "+" : ""}{Math.round(rt.total)}$</b> (محقق {Math.round(rt.realized)}$ · مفتوح {Math.round(rt.unrealized)}$) من حد −{risk.dailyLossLimit}$ · رهانات مفتوحة <b>{rt.openBets}/{risk.maxOpenBets}</b></small>
        </div>
        <div className="cor-config">
          <label>حد الخسارة اليومي ($)<input type="number" min={0} step={50} value={risk.dailyLossLimit} onChange={(e) => setRisk({ dailyLossLimit: Math.max(0, Number(e.target.value) || 0) })} /></label>
          <label>أقصى رهانات مفتوحة<input type="number" min={1} max={20} value={risk.maxOpenBets} onChange={(e) => setRisk({ maxOpenBets: Math.max(1, Number(e.target.value) || 1) })} /></label>
          <label><input type="checkbox" checked={risk.sizing} onChange={(e) => setRisk({ sizing: e.target.checked })} /> عقدان عند قوة 85 أو أكثر</label>
        </div>
        <p className="pp-help">عند بلوغ حد الخسارة لا تُفتح صفقات «ادخل» جديدة لبقية اليوم، وتظهر الإشارة «محجوبة» مع السبب. 0 = بلا حد.</p>
      </div>

      {model.ready ? (
        <div className="pp-sec">
          <h4>أوزان أسئلة المحلل (أيها يصنع الفرق فعلاً)</h4>
          <table className="pp-t2"><thead><tr><th>السؤال</th><th>نجاح إذا تحقق</th><th>نجاح إذا لم يتحقق</th><th>الفرق</th></tr></thead><tbody>
            {model.checkWeights.map((c) => (
              <tr key={c.key}><td>{FEATURE_AR["check:" + c.key]?.replace("سؤال: ", "")}</td>
                <td>{c.whenPass !== null ? Math.round(c.whenPass * 100) + "%" : "—"}</td><td>{c.whenNot !== null ? Math.round(c.whenNot * 100) + "%" : "—"}</td>
                <td className={(c.edge ?? 0) > 0.05 ? "co-call" : (c.edge ?? 0) < -0.05 ? "co-put" : ""}>{c.edge !== null ? `${c.edge > 0 ? "+" : ""}${Math.round(c.edge * 100)}` : "—"}</td></tr>
            ))}
          </tbody></table>
          <small className="pp-help">الفرق الموجب = السؤال يميّز الصفقات الرابحة، فيرفع التعلّم وزنه تلقائياً؛ السالب أو القريب من صفر = لا يفيد.</small>
        </div>
      ) : null}

      <div className="pp-sec">
        <h4>ظروف خاسرة تُمنع تلقائياً <label className="pp-tog"><input type="checkbox" checked={autoBlock} onChange={(e) => setAutoBlock(e.target.checked)} /> تفعيل المنع</label></h4>
        {model.blocks.length ? <ul className="pp-ul">{model.blocks.map((b) => <li key={b.feature + b.value} className="co-put">{b.text}</li>)}</ul>
          : <small className="pp-help">لا يوجد ظرف خاسر مؤكد بعد (يحتاج {BLOCK_MIN} صفقة على الأقل في الظرف، ونجاحاً أقل من المعدل بـ 20 نقطة، ومتوسط خسارة 10% أو أكثر).</small>}
      </div>

      {journal.length ? (
        <div className="pp-sec">
          <h4>سجل التعلّم</h4>
          <ul className="pp-ul">{journal.slice(0, 20).map((j, i) => <li key={i}><small>{hhmm(j.at)}</small> {j.text}</li>)}</ul>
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
