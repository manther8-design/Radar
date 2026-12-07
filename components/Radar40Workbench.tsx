"use client";

import React, { useEffect, useMemo, useState } from "react";
import { parseYahooChart, type WatchCardState } from "@/lib/engine/watchSnapshot";
import {
  runWalkForwardBacktest40,
  validateWeightsOutOfSample,
  type BacktestReport40,
  type OutOfSampleValidation40,
} from "@/lib/engine/backtest40";
import { DEFAULT_WEIGHTS_40, type ScoreWeights40 } from "@/lib/engine/opportunity40";
import { evaluateStockMarketOverlay, type MarketContextReport } from "@/lib/engine/v4/marketContext";
import type { MtfConfluenceReport } from "@/lib/engine/v4/mtfConfluence";
import { evaluateRiskPlan } from "@/lib/engine/v4/riskEngine";
import type {
  BatchedOptionsCluster,
  OptionDirectionFilter,
  OptionsIntelligenceReport,
  RankedOptionContract,
} from "@/lib/engine/v4/optionsEngine";
import type { MultiOptionsScanResponse } from "@/app/api/yahoo/options/scan/route";
import { analyzePatternMemory, type PatternMemoryReport } from "@/lib/engine/v4/patternMemory";
import type { NewsCatalystReport } from "@/lib/engine/v4/newsCatalyst";
import { computeSuggestedWeights40, useRadar40Store } from "@/lib/store/radar40Store";
import { useWatchdogStore } from "@/lib/store/watchdogStore";
import { useRiskStore } from "@/lib/store/riskStore";
import { watchDetailHref } from "@/hooks/useBootFromUrl";
import type { Timeframe } from "@/lib/types/market";

export type Radar40SubTab = "radar" | "options" | "alerts" | "backtest" | "calibration";

function fmtMoney(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? "—" : `$${v.toFixed(2)}`;
}
function fmtNotional(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(0)}K`;
  return `$${Math.round(v)}`;
}

const DATA_ROADMAP = [
  { stage: "1. التطوير (Dev)", data: "Yahoo OHLCV + Extended Hours (بدون L2 اصطناعي)", cost: "$0", status: "ACTIVE" },
  { stage: "2. الاختبار (Backtest)", data: "Walk-Forward التاريخي + خصم السبريد والانزلاق", cost: "$0", status: "ACTIVE" },
  { stage: "3. تشغيل تجريبي", data: "Finnhub Trades (Tick Rule + Unknown)", cost: "مجاني / منخفض", status: "PLUGGABLE" },
  { stage: "4. تشغيل احترافي", data: "Polygon Trades + Real L1 Quotes (Bid/Ask حقيقي)", cost: "حسب الباقة", status: "PLUGGABLE" },
  { stage: "5. تطوير مؤسسي", data: "L2 Market Depth", cost: "لاحقاً", status: "DEFERRED" },
  { stage: "6. تطوير متقدم", data: "L3 Order-by-Order", cost: "فقط عند ثبات الفائدة", status: "DEFERRED" },
];

export default function Radar40Workbench({
  tab,
  cards,
  timeframe,
  onSelectTab,
}: {
  tab: Radar40SubTab;
  cards: WatchCardState[];
  timeframe: Timeframe;
  onSelectTab: (next: Radar40SubTab) => void;
}) {
  const [top10, setTop10] = useState(false);
  const [hideWeak, setHideWeak] = useState(false);
  const [dirFilter, setDirFilter] = useState<"ALL" | "CALL" | "PUT" | "EARLY" | "STRONG">("ALL");
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);

  // Market Context (SPY/QQQ/IWM/VIX/Sectors)
  const [marketCtx, setMarketCtx] = useState<MarketContextReport | null>(null);

  // Multi-Timeframe 8-TF state
  const [mtfLoading, setMtfLoading] = useState(false);
  const [mtfReport, setMtfReport] = useState<MtfConfluenceReport | null>(null);

  // Pattern Memory (#26) & News Catalysts (#22)
  const [patLoading, setPatLoading] = useState(false);
  const [patReport, setPatReport] = useState<PatternMemoryReport | null>(null);
  const [newsLoading, setNewsLoading] = useState(false);
  const [newsReport, setNewsReport] = useState<NewsCatalystReport | null>(null);

  // Out-of-Sample Calibration Validation (#21)
  const [oosLoading, setOosLoading] = useState(false);
  const [oosReport, setOosReport] = useState<OutOfSampleValidation40 | null>(null);

  // Options Intelligence state (single-stock + full watchlist scan, CALL+PUT)
  const [optScope, setOptScope] = useState<"watchlist" | "single">("watchlist");
  const [optView, setOptView] = useState<"best" | "largest" | "batched" | "all">("best");
  const [optSymbol, setOptSymbol] = useState("NVDA");
  const [optDir, setOptDir] = useState<OptionDirectionFilter>("ALL");
  const [optExp, setOptExp] = useState<string>("ALL");
  const [optMinVol, setOptMinVol] = useState<number>(0);
  const [optLoading, setOptLoading] = useState(false);
  const [optReport, setOptReport] = useState<OptionsIntelligenceReport | null>(null);
  const [multiOptReport, setMultiOptReport] = useState<MultiOptionsScanResponse | null>(null);

  // Backtester state
  const [btSymbol, setBtSymbol] = useState("NVDA");
  const [btRange, setBtRange] = useState<"6mo" | "1y" | "2y" | "5y">("1y");
  const [btMinScore, setBtMinScore] = useState(65);
  const [btHoldBars, setBtHoldBars] = useState(5);
  const [btSlippageBps, setBtSlippageBps] = useState(10);
  const [btLoading, setBtLoading] = useState(false);
  const [btError, setBtError] = useState<string | null>(null);
  const [btReport, setBtReport] = useState<BacktestReport40 | null>(null);

  const weights = useRadar40Store((s) => s.weights);
  const adaptiveEnabled = useRadar40Store((s) => s.adaptiveEnabled);
  const calibrationHistory = useRadar40Store((s) => s.calibrationHistory);
  const alertHistory = useRadar40Store((s) => s.alertHistory);
  const signalLedger = useRadar40Store((s) => s.signalLedger);
  const setAdaptiveEnabled = useRadar40Store((s) => s.setAdaptiveEnabled);
  const applyWeights = useRadar40Store((s) => s.applyWeights);
  const rollbackCalibration = useRadar40Store((s) => s.rollbackCalibration);
  const resetWeights = useRadar40Store((s) => s.resetWeights);
  const clearAlerts = useRadar40Store((s) => s.clearAlerts);
  const watchdog = useWatchdogStore((s) => s.report);
  const outageLog = useWatchdogStore((s) => s.outageLog);

  const riskCfg = useRiskStore();

  // Fetch Market Context on mount + every 90s
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/market-context", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as MarketContextReport;
        if (alive) setMarketCtx(data);
      } catch {
        // ignore transient network errors
      }
    };
    void load();
    const id = setInterval(() => void load(), 90_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const ranked = useMemo(() => {
    const ready = cards.filter((c) => c.radar40 != null);
    const sorted = [...ready].sort((a, b) => {
      const ra = a.radar40!;
      const rb = b.radar40!;
      if (rb.priorityRank !== ra.priorityRank) return rb.priorityRank - ra.priorityRank;
      return rb.score - ra.score;
    });
    let filtered = sorted.filter((c) => {
      const r = c.radar40!;
      if (hideWeak && r.excluded) return false;
      if (dirFilter === "CALL" && r.direction !== "CALL") return false;
      if (dirFilter === "PUT" && r.direction !== "PUT") return false;
      if (dirFilter === "EARLY" && !r.accumulation.isEarlyAccumulation && r.timing !== "PRE-BREAKOUT") return false;
      if (dirFilter === "STRONG" && r.score < 80) return false;
      return true;
    });
    if (top10) filtered = filtered.slice(0, 10);
    return filtered;
  }, [cards, hideWeak, dirFilter, top10]);

  const activeCard = useMemo(() => {
    if (selectedSymbol) {
      const hit = ranked.find((c) => c.symbol === selectedSymbol) ?? cards.find((c) => c.symbol === selectedSymbol);
      if (hit?.radar40) return hit;
    }
    return ranked[0] ?? null;
  }, [selectedSymbol, ranked, cards]);

  const calibration = useMemo(() => computeSuggestedWeights40(signalLedger, weights), [signalLedger, weights]);

  async function loadMtf(symbol: string) {
    setMtfLoading(true);
    try {
      const res = await fetch(`/api/mtf/${encodeURIComponent(symbol)}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as MtfConfluenceReport;
      setMtfReport(data);
    } finally {
      setMtfLoading(false);
    }
  }

  async function loadPatternMemory(symbol: string) {
    setPatLoading(true);
    try {
      const res = await fetch(`/api/yahoo/chart/${encodeURIComponent(symbol)}?interval=1d&range=2y`, { cache: "no-store" });
      if (!res.ok) return;
      const parsed = parseYahooChart(await res.json());
      setPatReport(analyzePatternMemory(symbol, parsed.bars));
    } finally {
      setPatLoading(false);
    }
  }

  async function loadNews(symbol: string) {
    setNewsLoading(true);
    try {
      const res = await fetch(`/api/news/${encodeURIComponent(symbol)}`, { cache: "no-store" });
      if (!res.ok) return;
      setNewsReport((await res.json()) as NewsCatalystReport);
    } finally {
      setNewsLoading(false);
    }
  }

  async function runOosValidation(symbol = "NVDA") {
    setOosLoading(true);
    try {
      const res = await fetch(`/api/yahoo/chart/${encodeURIComponent(symbol)}?interval=1d&range=2y`, { cache: "no-store" });
      if (!res.ok) return;
      const parsed = parseYahooChart(await res.json());
      setOosReport(validateWeightsOutOfSample(symbol, parsed.bars, calibration.suggested));
    } finally {
      setOosLoading(false);
    }
  }

  async function loadOptions(symbolOverride?: string, dirOverride?: OptionDirectionFilter, expOverride?: string) {
    const sym = (symbolOverride ?? optSymbol).trim().toUpperCase();
    const dir = dirOverride ?? optDir;
    const exp = expOverride ?? (symbolOverride && symbolOverride !== optSymbol ? "ALL" : optExp);
    if (!sym) return;
    setOptScope("single");
    setOptSymbol(sym);
    setOptDir(dir);
    setOptExp(exp);
    setOptLoading(true);
    try {
      const res = await fetch(
        `/api/yahoo/options/${encodeURIComponent(sym)}?direction=${dir}&expiration=${encodeURIComponent(exp)}`,
        { cache: "no-store" },
      );
      if (!res.ok) return;
      const data = (await res.json()) as OptionsIntelligenceReport;
      setOptReport(data);
    } finally {
      setOptLoading(false);
    }
  }

  async function scanAllWatchlistOptions(dirOverride?: OptionDirectionFilter) {
    const dir = dirOverride ?? optDir;
    const symbols = cards.map((c) => c.symbol).filter((s) => s && !s.includes("."));
    if (!symbols.length) return;
    setOptScope("watchlist");
    setOptDir(dir);
    setOptLoading(true);
    try {
      const res = await fetch("/api/yahoo/options/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbols, direction: dir }),
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as MultiOptionsScanResponse;
      setMultiOptReport(data);
    } finally {
      setOptLoading(false);
    }
  }

  async function runBacktest(symbolOverride?: string) {
    const sym = (symbolOverride ?? btSymbol).trim().toUpperCase();
    if (!sym) return;
    setBtSymbol(sym);
    setBtLoading(true);
    setBtError(null);
    try {
      const res = await fetch(`/api/yahoo/chart/${encodeURIComponent(sym)}?interval=1d&range=${btRange}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as unknown;
      const parsed = parseYahooChart(json);
      if (parsed.bars.length < 40) throw new Error("البيانات التاريخية غير كافية (مطلوب 40 شمعة على الأقل)");
      const rep = runWalkForwardBacktest40(sym, parsed.bars, {
        minScore: btMinScore,
        holdBars: btHoldBars,
        slippageBps: btSlippageBps,
        weights,
      });
      setBtReport(rep);
    } catch (e) {
      setBtError(e instanceof Error ? e.message : String(e));
    } finally {
      setBtLoading(false);
    }
  }

  const contextStrip = marketCtx && (
    <div className="r40-ctx-bar" dir="rtl">
      <span className={`r40-tag ${marketCtx.regime === "RISK_ON" ? "buy" : marketCtx.regime === "RISK_OFF" ? "sell" : "neutral"}`}>
        {marketCtx.regime}
      </span>
      <span>{marketCtx.summaryAr}</span>
      <span className="r40-sub">
        SMH {marketCtx.sectors.SMH?.changePct ?? "—"}% · XLK {marketCtx.sectors.XLK?.changePct ?? "—"}% · XLF {marketCtx.sectors.XLF?.changePct ?? "—"}%
      </span>
    </div>
  );

  if (tab === "radar") {
    const r = activeCard?.radar40 ?? null;
    const overlay = activeCard && r
      ? evaluateStockMarketOverlay(activeCard.symbol, activeCard.changePct, r.direction, r.signalStrength, marketCtx)
      : null;
    const riskPlan = activeCard && r && activeCard.price != null
      ? evaluateRiskPlan(
          {
            symbol: activeCard.symbol,
            entryPrice: activeCard.price,
            stopLoss: r.plan.stopLoss,
            targetPrice: r.plan.targets[1] ?? null,
            atrPct: (r.plan.atr / Math.max(activeCard.price, 1)) * 100,
            vixPrice: marketCtx?.indices["^VIX"]?.price ?? null,
            dataConfidenceScore: r.dataConfidence.score,
          },
          riskCfg,
        )
      : null;

    return (
      <div className="r40-wrap" dir="rtl">
        {contextStrip}
        <div className="r40-toolbar">
          <div className="r40-controls">
            <select
              className="r40-input"
              value={dirFilter}
              onChange={(e) => setDirFilter(e.target.value as typeof dirFilter)}
            >
              <option value="ALL">الكل (CALL + PUT)</option>
              <option value="CALL">CALL فقط</option>
              <option value="PUT">PUT / ضغط بيع</option>
              <option value="EARLY">تجميع مبكر / قبل الاختراق</option>
              <option value="STRONG">A+ / A (≥ 80)</option>
            </select>
            <label className="r40-check">
              <input type="checkbox" checked={top10} onChange={(e) => setTop10(e.target.checked)} />
              <span>أفضل 10 فرص</span>
            </label>
            <label className="r40-check">
              <input type="checkbox" checked={hideWeak} onChange={(e) => setHideWeak(e.target.checked)} />
              <span>إخفاء الضعيفة (&lt;60)</span>
            </label>
          </div>
          <div className="r40-note-pill">
            لا يتم إنشاء دفتر أوامر اصطناعي — قوة الإشارة منفصلة عن ثقة البيانات
          </div>
        </div>

        <div className="r40-table-wrap">
          <table className="r40-table">
            <thead>
              <tr>
                <th>Symbol</th>
                <th>Price / RS</th>
                <th>Signal / Data Conf</th>
                <th>Stage &amp; Explosion</th>
                <th>Volume</th>
                <th>Absorption / Dist</th>
                <th>Signal &amp; Gate</th>
                <th>State</th>
                <th>Entry / SL / TP1</th>
              </tr>
            </thead>
            <tbody>
              {ranked.length === 0 ? (
                <tr>
                  <td colSpan={9} className="r40-empty">
                    لا توجد أسهم مطابقة للفلتر الحالي أو البيانات قيد التحميل…
                  </td>
                </tr>
              ) : (
                ranked.map((card) => {
                  const rep = card.radar40!;
                  const inst = rep.institutional;
                  const ov = evaluateStockMarketOverlay(card.symbol, card.changePct, rep.direction, rep.signalStrength, marketCtx);
                  const sel = activeCard?.symbol === card.symbol;
                  const dirCls = rep.direction === "CALL" ? "buy" : rep.direction === "PUT" ? "sell" : "neutral";
                  return (
                    <tr
                      key={card.symbol}
                      className={`r40-row${sel ? " is-selected" : ""}${rep.accumulation.isEarlyAccumulation ? " is-early" : ""}`}
                      onClick={() => setSelectedSymbol(card.symbol)}
                    >
                      <td>
                        <strong>{card.symbol}</strong>
                        <div className="r40-sub">قطاع: {ov.sectorNameAr} · {card.situation}</div>
                      </td>
                      <td className="r40-mono">
                        {fmtMoney(card.price)}
                        <div className={card.changePct != null && card.changePct >= 0 ? "r40-up" : "r40-dn"}>
                          {card.changePct == null ? "—" : `${card.changePct >= 0 ? "+" : ""}${card.changePct.toFixed(2)}%`}
                          {ov.rsVsSpy != null && (
                            <small className="r40-sub"> · RS {ov.rsVsSpy >= 0 ? "+" : ""}{ov.rsVsSpy}%</small>
                          )}
                        </div>
                      </td>
                      <td>
                        <strong style={{ fontSize: 14 }}>{rep.signalStrength}</strong>/100 ({rep.grade})
                        <div className="r40-sub">
                          ثقة البيانات {rep.dataConfidence.score}/100 ({rep.dataConfidence.feedMode})
                        </div>
                      </td>
                      <td>
                        <span className={`r40-tag ${inst.preWaveStage.inTargetZone ? "early" : inst.preWaveStage.stage >= 6 ? "late" : "neutral"}`}>
                          Stage {inst.preWaveStage.stage}
                        </span>{" "}
                        <span className={`r40-tag ${inst.explosion.inIdealWindow ? "buy" : "neutral"}`}>
                          Lvl {inst.explosion.level}
                        </span>
                        <div className="r40-sub">{rep.timingAr}</div>
                      </td>
                      <td className="r40-mono">
                        {rep.rvol}×
                        <div className="r40-sub">سرعة {rep.velocityMult}×</div>
                      </td>
                      <td>
                        <div>{inst.absorption.side === "NONE" ? "—" : `${inst.absorption.side === "BUY_ABSORPTION" ? "Buy Abs" : "Sell Abs"} ${inst.absorption.score}`}</div>
                        <div className="r40-sub">{inst.distribution.badge}</div>
                      </td>
                      <td>
                        <span className={`r40-tag ${dirCls}`}>{rep.signalTag}</span>
                        <div className={rep.entryGate.allowed ? "r40-up" : "r40-sub"} style={{ fontSize: 10, marginTop: 2 }}>
                          {rep.entryGate.allowed ? "✓ بوابة الدخول مفتوحة" : "⛔ محجوب بالبوابات"}
                        </div>
                      </td>
                      <td>
                        <span className="r40-tag state">{rep.alertState}</span>
                      </td>
                      <td className="r40-mono" dir="ltr" style={{ fontSize: 11 }}>
                        {rep.plan.entryZone
                          ? `${fmtMoney(rep.plan.entryZone[0])}–${fmtMoney(rep.plan.entryZone[1])} | SL ${fmtMoney(rep.plan.stopLoss)} | TP1 ${fmtMoney(rep.plan.targets[0])}`
                          : "انتظار"}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {activeCard && r && (
          <div className="r40-detail">
            <div className="r40-detail-head">
              <div>
                <strong>
                  {activeCard.symbol} — {r.direction} Candidate · {r.signalTag} ({r.signalStrength}/100)
                </strong>
                <div className="r40-sub">
                  {r.confidenceNoteAr} · {r.reasonsAr.join(" | ")}
                </div>
                {overlay?.marketWarningAr && (
                  <div className="r40-dn" style={{ fontSize: 11, marginTop: 3 }}>
                    ⚠️ {overlay.marketWarningAr}
                  </div>
                )}
              </div>
              <div className="r40-detail-actions">
                <a
                  className="ui-button"
                  href={watchDetailHref(activeCard.symbol, timeframe)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  فتح الشارت الكامل
                </a>
                <button
                  type="button"
                  className="ui-button"
                  disabled={mtfLoading}
                  onClick={() => void loadMtf(activeCard.symbol)}
                >
                  {mtfLoading ? "فحص 8 أطر…" : "توافق 8 أطر"}
                </button>
                <button
                  type="button"
                  className="ui-button"
                  disabled={patLoading}
                  onClick={() => void loadPatternMemory(activeCard.symbol)}
                >
                  {patLoading ? "مقارنة أنماط…" : "ذاكرة الأنماط"}
                </button>
                <button
                  type="button"
                  className="ui-button"
                  disabled={newsLoading}
                  onClick={() => void loadNews(activeCard.symbol)}
                >
                  {newsLoading ? "جلب الأخبار…" : "أخبار ومحفزات"}
                </button>
                <button
                  type="button"
                  className="ui-button"
                  onClick={() => {
                    onSelectTab("options");
                    void loadOptions(activeCard.symbol, "ALL", "ALL");
                  }}
                >
                  تحليل عقود الخيارات
                </button>
                <button
                  type="button"
                  className="ui-button is-primary"
                  onClick={() => {
                    onSelectTab("backtest");
                    void runBacktest(activeCard.symbol);
                  }}
                >
                  اختبار تاريخي
                </button>
              </div>
            </div>

            {patReport && patReport.symbol === activeCard.symbol && (
              <div className="r40-box" style={{ marginBottom: 10 }}>
                <h4>ذاكرة الأنماط التاريخية (#26) — {patReport.summaryAr}</h4>
                <div className="r40-kv">
                  <span>متوسط الحركة (+3د / +5د / +10د)</span>
                  <span className="r40-mono">
                    {patReport.avgForward3dPct}% / {patReport.avgForward5dPct}% / {patReport.avgForward10dPct}%
                  </span>
                </div>
                <div className="r40-kv">
                  <span>متوسط MFE / MAE (5 جلسات)</span>
                  <span className="r40-mono">
                    <b className="r40-up">+{patReport.avgMfe5dPct}%</b> / <b className="r40-dn">{patReport.avgMae5dPct}%</b>
                  </span>
                </div>
                <div className="r40-sub" style={{ marginTop: 4 }}>{patReport.disclaimerAr}</div>
              </div>
            )}

            {newsReport && newsReport.symbol === activeCard.symbol && (
              <div className="r40-box" style={{ marginBottom: 10 }}>
                <h4>أخبار ومحفزات (#22) — {newsReport.summaryAr}</h4>
                {newsReport.items.slice(0, 4).map((n, idx) => (
                  <div key={idx} className="r40-kv">
                    <span>
                      <span className={`r40-tag ${n.tone === "POSITIVE" ? "buy" : n.tone === "NEGATIVE" ? "sell" : "neutral"}`}>
                        {n.categoryAr}
                      </span>{" "}
                      {n.link ? (
                        <a href={n.link} target="_blank" rel="noopener noreferrer" style={{ color: "inherit" }}>
                          {n.title}
                        </a>
                      ) : (
                        n.title
                      )}
                    </span>
                    <span className="r40-mono r40-sub">{n.ageHours}h · {n.publisher}</span>
                  </div>
                ))}
                <div className="r40-sub" style={{ marginTop: 4 }}>{newsReport.disclaimerAr}</div>
              </div>
            )}

            {mtfReport && mtfReport.symbol === activeCard.symbol && (
              <div className="r40-box" style={{ marginBottom: 10 }}>
                <h4>توافق الأطر الزمنية المتعددة (#15) — {mtfReport.headlineAr} ({mtfReport.alignmentScore}%)</h4>
                {mtfReport.conflictWarningAr && (
                  <div className="r40-dn" style={{ fontSize: 12, marginBottom: 6 }}>
                    {mtfReport.conflictWarningAr}
                  </div>
                )}
                <div className="r40-mtf-grid">
                  {mtfReport.frames.map((f) => (
                    <div key={f.tf} className="r40-tp">
                      <strong>{f.tf}</strong>{" "}
                      <span className={`r40-tag ${f.bias === "BULLISH" ? "buy" : f.bias === "BEARISH" ? "sell" : "neutral"}`}>
                        {f.bias}
                      </span>
                      <div className="r40-sub">{f.roleAr} · {f.strength}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="r40-detail-grid">
              <div className="r40-box">
                <h4>التجميع المبكر ({r.accumulation.signalsHit}/{r.accumulation.signalsAvailable} متاح)</h4>
                {r.accumulation.checklist.map((c) => (
                  <div key={c.key} className={`r40-kv ${c.status === "HIT" ? "r40-up" : "r40-sub"}`}>
                    <span>
                      {c.status === "HIT" ? "✓" : c.status === "UNAVAILABLE" ? "–" : "○"} {c.ar}
                    </span>
                    <span>{c.status === "UNAVAILABLE" ? "غير متاح" : c.status}</span>
                  </div>
                ))}
              </div>

              <div className="r40-box">
                <h4>تقييم الـ100 نقطة ({r.scoreBasis === "FULL_ORDER_FLOW" ? "تدفق كامل" : "OHLCV فقط"})</h4>
                {(Object.keys(DEFAULT_WEIGHTS_40) as Array<keyof ScoreWeights40>).map((k) => {
                  const val = r.scoreBreakdown[k];
                  const ew = r.effectiveWeights[k];
                  return (
                    <div key={k} className="r40-kv">
                      <span>{k}</span>
                      <span className="r40-mono">
                        {val == null ? "غير متاح (يتطلب T&S)" : `${val} / ${ew}`}
                      </span>
                    </div>
                  );
                })}
                {riskPlan && (
                  <>
                    <h4 style={{ marginTop: 12 }}>إدارة المخاطرة وحجم الصفقة (#19)</h4>
                    <div className="r40-kv">
                      <span>ميزانية المخاطرة (معامل تقلب {riskPlan.volatilityScale}×)</span>
                      <span className="r40-mono">${riskPlan.adjustedRiskUsd} / ${riskPlan.riskBudgetUsd}</span>
                    </div>
                    <div className="r40-kv">
                      <span>حجم الأسهم المقترح / التعرض</span>
                      <span className="r40-mono">{riskPlan.recommendedShares} سهم (${riskPlan.positionNotionalUsd}) · {riskPlan.portfolioExposurePct}%</span>
                    </div>
                    <div className="r40-kv">
                      <span>القطاع / Risk of Ruin</span>
                      <span className="r40-mono">{riskPlan.sectorEtf} ({riskPlan.sectorOpenCount} مفتوح) · RoR {riskPlan.riskOfRuinPct}%</span>
                    </div>
                    {!riskPlan.allowed && riskPlan.blockedReasonsAr[0] && (
                      <div className="r40-dn" style={{ fontSize: 11, marginTop: 4 }}>
                        ⛔ {riskPlan.blockedReasonsAr.join(" · ")}
                      </div>
                    )}
                    {riskPlan.warningsAr.map((w, i) => (
                      <div key={i} className="r40-sub" style={{ marginTop: 2 }}>⚠️ {w}</div>
                    ))}
                  </>
                )}
              </div>

              <div className="r40-box">
                <h4>سيناريو الصفقة (Entry / Stop / Targets 1–6)</h4>
                <div className="r40-kv">
                  <span>منطقة الدخول</span>
                  <span className="r40-mono">
                    {r.plan.entryZone ? `${fmtMoney(r.plan.entryZone[0])} – ${fmtMoney(r.plan.entryZone[1])}` : "—"}
                  </span>
                </div>
                <div className="r40-kv">
                  <span>مستوى الإلغاء (Stop)</span>
                  <span className="r40-mono r40-dn">{fmtMoney(r.plan.stopLoss)}</span>
                </div>
                <div className="r40-kv">
                  <span>المخاطرة / RR</span>
                  <span className="r40-mono">
                    {fmtMoney(r.plan.riskPerShare)} ({r.plan.riskPct ?? "—"}%) · RR {r.plan.riskReward ?? "—"}
                  </span>
                </div>
                <div className="r40-kv">
                  <span>قوة نسبية (RS vs SPY / Sector)</span>
                  <span className="r40-mono">
                    {overlay?.rsVsSpy != null ? `${overlay.rsVsSpy >= 0 ? "+" : ""}${overlay.rsVsSpy}%` : "—"} /{" "}
                    {overlay?.rsVsSector != null ? `${overlay.rsVsSector >= 0 ? "+" : ""}${overlay.rsVsSector}%` : "—"}
                  </span>
                </div>
                <div className="r40-tps">
                  {r.plan.targets.length
                    ? r.plan.targets.map((tp, idx) => (
                        <span key={idx} className="r40-tp">
                          TP{idx + 1}: {fmtMoney(tp)}
                        </span>
                      ))
                    : <span className="r40-sub">بانتظار تأكيد الاتجاه</span>}
                </div>

                <h4 style={{ marginTop: 12 }}>جودة البيانات والبوابات الإلزامية (#24)</h4>
                <div className="r40-kv">
                  <span>قوة الإشارة vs ثقة البيانات</span>
                  <span className="r40-mono">
                    {r.signalStrength}/100 vs {r.dataConfidence.score}/100 ({r.dataConfidence.tier})
                  </span>
                </div>
                <div className="r40-kv">
                  <span>بوابة الدخول الإلزامية</span>
                  <span className={r.entryGate.allowed ? "r40-up" : "r40-dn"}>
                    {r.entryGate.allowed ? "✓ جميع الشروط متحققة" : `⛔ محجوب (${r.entryGate.blockedReasonsAr[0]})`}
                  </span>
                </div>
                <div className="r40-kv">
                  <span>الجلسة / المرحلة / الانفجار</span>
                  <span>{r.sessionInfo.labelAr} · S{r.institutional.preWaveStage.stage} · L{r.institutional.explosion.level}</span>
                </div>
                <div className="r40-kv">
                  <span>الامتصاص / Sweep / التوزيع</span>
                  <span>{r.institutional.absorption.score} · {r.institutional.sweep.qualityScore} · {r.institutional.distribution.badge}</span>
                </div>
                <div className="r40-sub" style={{ marginTop: 6 }}>
                  {r.institutional.liquidity.disclosureAr}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (tab === "options") {
    const isMulti = optScope === "watchlist";
    const activeContractsRaw: RankedOptionContract[] = isMulti
      ? optView === "best"
        ? multiOptReport?.bestOpportunities ?? []
        : optView === "largest"
          ? multiOptReport?.largestByVolume ?? []
          : multiOptReport?.allContracts ?? []
      : optView === "best"
        ? optReport?.contracts ?? []
        : optView === "largest"
          ? optReport?.largestByVolume ?? []
          : optReport?.allContracts ?? [];

    const filteredContracts = activeContractsRaw.filter((c) => {
      if (optDir !== "ALL" && c.type !== optDir) return false;
      if (optMinVol > 0 && c.volume < optMinVol) return false;
      return true;
    });

    const activeBatches: BatchedOptionsCluster[] = (
      isMulti ? multiOptReport?.batchedClusters ?? [] : optReport?.batchedClusters ?? []
    ).filter((b) => optDir === "ALL" || b.side === optDir);

    return (
      <div className="r40-wrap" dir="rtl">
        {contextStrip}
        <div className="r40-toolbar">
          <div className="r40-controls">
            <button
              type="button"
              className={`ui-button ${isMulti ? "is-primary" : ""}`}
              disabled={optLoading}
              onClick={() => void scanAllWatchlistOptions()}
            >
              {optLoading && isMulti ? "جاري مسح جميع الأسهم…" : `مسح خيارات القائمة كاملة (${cards.length} سهم)`}
            </button>
            <span className="r40-sub">أو سهم محدد:</span>
            <input
              className="r40-input"
              style={{ width: 85 }}
              value={optSymbol}
              onChange={(e) => setOptSymbol(e.target.value.toUpperCase())}
              placeholder="NVDA"
            />
            <select
              className="r40-input"
              value={optDir}
              onChange={(e) => setOptDir(e.target.value as OptionDirectionFilter)}
            >
              <option value="ALL">الكل (CALL + PUT)</option>
              <option value="CALL">CALL (شراء فقط)</option>
              <option value="PUT">PUT (بيع فقط)</option>
            </select>
            {!isMulti && (
              <select
                className="r40-input"
                value={optExp}
                onChange={(e) => {
                  const nextExp = e.target.value;
                  setOptExp(nextExp);
                  void loadOptions(optSymbol, optDir, nextExp);
                }}
                title="تاريخ انتهاء العقد"
              >
                <option value="ALL">جميع التواريخ (متنوع)</option>
                {(optReport?.availableExpirations ?? []).map((ex) => (
                  <option key={ex.date} value={ex.date}>
                    {ex.date} ({ex.dte} يوم)
                  </option>
                ))}
              </select>
            )}
            <input
              className="r40-input"
              type="number"
              style={{ width: 92 }}
              value={optMinVol || ""}
              onChange={(e) => setOptMinVol(Math.max(0, Number(e.target.value) || 0))}
              placeholder="أقل حجم"
              title="فلتر الحد الأدنى للحجم"
            />
            <button
              type="button"
              className={`ui-button ${!isMulti ? "is-primary" : ""}`}
              disabled={optLoading}
              onClick={() => void loadOptions(optSymbol, optDir, optExp)}
            >
              {optLoading && !isMulti ? "جلب السهم…" : "فحص سهم محدد"}
            </button>
          </div>
        </div>

        <div className="r40-toolbar" style={{ marginTop: -2 }}>
          <div className="r40-tabs">
            <button type="button" className={`ui-button ${optView === "best" ? "is-primary" : ""}`} onClick={() => setOptView("best")}>
              أقوى الفرص
            </button>
            <button type="button" className={`ui-button ${optView === "largest" ? "is-primary" : ""}`} onClick={() => setOptView("largest")}>
              أكبر الصفقات بالحجم والقيمة
            </button>
            <button type="button" className={`ui-button ${optView === "batched" ? "is-primary" : ""}`} onClick={() => setOptView("batched")}>
              صفقات كبيرة على دفعات ({activeBatches.length})
            </button>
            <button type="button" className={`ui-button ${optView === "all" ? "is-primary" : ""}`} onClick={() => setOptView("all")}>
              كل العقود (CALL + PUT)
            </button>
          </div>
          <span className="r40-note-pill">
            {isMulti && multiOptReport
              ? `ممسوح ${multiOptReport.availableSymbols}/${multiOptReport.scanned} سهم · ${multiOptReport.totalContracts} عقد · CALL ${fmtNotional(multiOptReport.totalCallNotionalUsd)} / PUT ${fmtNotional(multiOptReport.totalPutNotionalUsd)}`
              : optReport?.available
                ? `${optReport.symbol} · ${optReport.noteAr}`
                : "اضغط «مسح خيارات القائمة كاملة» لجلب جميع خيارات الشراء والبيع"}
          </span>
        </div>

        {isMulti && !multiOptReport ? (
          <div className="r40-empty">
            اضغط <strong>«مسح خيارات القائمة كاملة»</strong> لمسح جميع أسهم القائمة وجلب كل عقود CALL وPUT، أقوى الفرص، أكبر الصفقات بالحجم، والصفقات الكبيرة على دفعات.
          </div>
        ) : !isMulti && (!optReport || !optReport.available) ? (
          <div className="r40-empty">{optReport?.noteAr ?? "اختر سهماً واضغط «فحص سهم محدد»."}</div>
        ) : optView === "batched" ? (
          <div className="r40-alerts">
            {activeBatches.length === 0 ? (
              <div className="r40-empty">لم يتم رصد تجميع دفعات كبيرة مطابق للفلتر الحالي.</div>
            ) : (
              activeBatches.map((b) => (
                <div key={`${b.symbol}:${b.side}`} className={`r40-alert-row state-${b.side === "CALL" ? "OPPORTUNITY" : "RISK"}`}>
                  <div>
                    <strong>{b.symbol}</strong>{" "}
                    <span className={`r40-tag ${b.side === "CALL" ? "buy" : "sell"}`}>{b.side}</span>{" "}
                    <span className={`r40-tag ${b.intensity === "HIGH" ? "early" : "neutral"}`}>
                      {b.intensity === "HIGH" ? "دفعات قوية" : "دفعات متوسطة"} · {b.batchCount} عقود
                    </span>
                    {b.uoaCount > 0 && <span className="r40-tag state">UOA ×{b.uoaCount}</span>}
                    <div style={{ marginTop: 4 }}>{b.summaryAr}</div>
                    <div className="r40-sub r40-mono" dir="ltr">{b.strikesSummary}</div>
                  </div>
                  <div className="r40-mono" dir="ltr" style={{ textAlign: "end" }}>
                    <strong>{fmtNotional(b.totalNotionalUsd)}</strong>
                    <div className="r40-sub">Vol {b.totalVolume.toLocaleString("en-US")} · Spot {fmtMoney(b.spot)}</div>
                    <button
                      type="button"
                      className="ui-button"
                      style={{ marginTop: 4, padding: "2px 7px", fontSize: 11 }}
                      onClick={() => {
                        setOptView("all");
                        void loadOptions(b.symbol, b.side, "ALL");
                      }}
                    >
                      عرض كل عقود {b.symbol}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          <>
            {!isMulti && optReport && (
              <div className="r40-bt-grid" style={{ marginBottom: 12 }}>
                <div className="r40-box">
                  <h4>حجم وقيمة CALL / PUT</h4>
                  <div className="r40-kv"><span>Volume</span><span className="r40-mono" dir="ltr">{optReport.callVolume.toLocaleString("en-US")} / {optReport.putVolume.toLocaleString("en-US")}</span></div>
                  <div className="r40-kv"><span>Notional / PCR</span><span className="r40-mono" dir="ltr">{fmtNotional(optReport.callNotionalUsd)} / {fmtNotional(optReport.putNotionalUsd)} · {optReport.putCallRatio ?? "—"}</span></div>
                </div>
                <div className="r40-box">
                  <h4>التقلب المتوقع</h4>
                  <div className="r40-kv"><span>Avg ATM IV</span><span className="r40-mono">{optReport.avgAtmIvPct ?? "—"}%</span></div>
                  <div className="r40-kv"><span>Expected Move</span><span className="r40-mono" dir="ltr">±{fmtMoney(optReport.expectedMoveUsd)} (±{optReport.expectedMovePct ?? "—"}%)</span></div>
                </div>
                <div className="r40-box">
                  <h4>GEX &amp; UOA &amp; دفعات</h4>
                  <div className="r40-kv"><span>Net GEX Proxy</span><span className="r40-mono" dir="ltr">{optReport.netGexProxy?.toLocaleString("en-US") ?? "—"}</span></div>
                  <div className="r40-kv"><span>UOA / Batches</span><span className="r40-mono">{optReport.uoaContracts.length} / {optReport.batchedClusters.length}</span></div>
                </div>
                <div className="r40-box">
                  <h4>فلتر الجودة</h4>
                  <div className="r40-sub">{optReport.noteAr}</div>
                  {optReport.recommended && <div style={{ marginTop: 6 }}><strong>{optReport.recommended.qualityBadge}</strong></div>}
                </div>
              </div>
            )}

            <div className="r40-table-wrap">
              <table className="r40-table">
                <thead>
                  <tr>
                    <th>Symbol / Contract</th>
                    <th>Side &amp; Quality</th>
                    <th>Bid / Ask / Mid</th>
                    <th>Spread</th>
                    <th>Volume / OI</th>
                    <th>$ Notional</th>
                    <th>IV</th>
                    <th>Greeks (Δ / Γ / Θ)</th>
                    <th>Score &amp; Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredContracts.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="r40-empty">لا عقود مطابقة للفلاتر الحالية.</td>
                    </tr>
                  ) : (
                    filteredContracts.map((c) => (
                      <tr key={c.contractSymbol} className={c.isLargeBlock ? "r40-row is-early" : "r40-row"}>
                        <td className="r40-mono" dir="ltr">
                          <strong>{c.symbol} · {c.type} {c.strike}</strong>
                          <div className="r40-sub">{c.expiration} ({c.dte}d) · Spot {fmtMoney(c.spot)}</div>
                        </td>
                        <td>
                          <span className={`r40-tag ${c.type === "CALL" ? "buy" : "sell"}`}>{c.type}</span>{" "}
                          <span style={{ fontSize: 11 }}>{c.qualityBadge}</span>
                        </td>
                        <td className="r40-mono" dir="ltr">{fmtMoney(c.bid)} / {fmtMoney(c.ask)} ({fmtMoney(c.mid)})</td>
                        <td className="r40-mono" dir="ltr">{c.spreadPct}%</td>
                        <td className="r40-mono" dir="ltr">
                          <strong>{c.volume.toLocaleString("en-US")}</strong> / {c.openInterest.toLocaleString("en-US")} {c.volOiRatio != null ? `(${c.volOiRatio}×)` : "(—)"}
                        </td>
                        <td className="r40-mono" dir="ltr">
                          <strong>{fmtNotional(c.notionalUsd)}</strong>
                          {c.isLargeBlock && <div className="r40-up" style={{ fontSize: 10 }}>LARGE BLOCK</div>}
                          {c.isUoa && <div className="r40-sub" style={{ fontSize: 10 }}>UOA</div>}
                        </td>
                        <td className="r40-mono" dir="ltr">{c.ivPct}%</td>
                        <td className="r40-mono" dir="ltr" style={{ fontSize: 11 }}>
                          Δ{c.delta} · Γ{c.gamma} · Θ{c.theta}
                        </td>
                        <td>
                          <strong>{c.score}/100</strong>
                          {c.warnings.length > 0 && <div className="r40-dn" style={{ fontSize: 10 }}>{c.warnings.join(" · ")}</div>}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    );
  }

  if (tab === "alerts") {
    return (
      <div className="r40-wrap" dir="rtl">
        <div className="r40-toolbar">
          <strong>التنبيهات الذكية بتغير الحالة ({alertHistory.length})</strong>
          <button type="button" className="ui-button" onClick={clearAlerts}>
            مسح السجل
          </button>
        </div>
        <p className="r40-sub" style={{ marginBottom: 10 }}>
          لا يرسل تنبيهات مكررة — يُطلق فقط عند الانتقال بين الحالات: مراقبة → Early Watch → Opportunity → Breakout → Risk → Exit / Cancel.
        </p>
        <div className="r40-alerts">
          {alertHistory.length === 0 ? (
            <div className="r40-empty">لا تنبيهات مسجلة بعد — ستظهر تلقائياً عند تغيّر حالة أي سهم في القائمة.</div>
          ) : (
            alertHistory.map((a) => (
              <div key={a.id} className={`r40-alert-row state-${a.state}`}>
                <div>
                  <strong>{a.symbol}</strong> · <span className="r40-tag state">{a.state}</span> ·{" "}
                  <span>{a.titleAr}</span>
                  <div className="r40-sub">{a.reasonAr}</div>
                </div>
                <div className="r40-mono r40-sub">
                  {fmtMoney(a.price)} · Score {a.score} ({a.timing}) · {new Date(a.ts).toLocaleTimeString("en-GB")}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  if (tab === "backtest") {
    const sgnPct = (x: number) => `${x > 0 ? "+" : ""}${x}%`;
    const metricBox = (title: string, m: BacktestReport40["overall"]) => {
      const small = m.trades > 0 && m.trades < 20;
      const v = (x: React.ReactNode, cls = "") => <bdi dir="ltr" className={`r40-mono ${cls}`}>{x}</bdi>;
      return (
        <div className={`r40-box r40-btbox${m.trades === 0 ? " is-empty" : ""}`}>
          <h4>
            {title}
            {small ? <span className="r40-small" title="أقل من 20 صفقة — الأرقام غير موثوقة إحصائياً">عينة صغيرة</span> : null}
          </h4>
          {m.trades === 0 ? <p className="r40-sub">لا توجد صفقات في هذه الفترة.</p> : (
            <>
              <div className="r40-kv"><span>عدد الصفقات</span>{v(m.trades)}</div>
              <div className="r40-kv"><span>نسبة النجاح</span>{v(`${m.winRatePct}%`, m.winRatePct >= 50 ? "r40-up" : "r40-dn")}</div>
              <div className="r40-kv" title="متوسط صافي العائد لكل صفقة بعد التكاليف"><span>متوسط العائد للصفقة</span>{v(sgnPct(m.expectancyPct), m.expectancyPct >= 0 ? "r40-up" : "r40-dn")}</div>
              <div className="r40-kv" title="العائد مقاساً بمسافة الوقف (1R = مسافة الوقف)"><span>متوسط R</span>{v(`${m.avgR > 0 ? "+" : ""}${m.avgR}R`, m.avgR >= 0 ? "r40-up" : "r40-dn")}</div>
              <div className="r40-kv" title="مجموع الأرباح ÷ مجموع الخسائر — فوق 1.5 جيد"><span>معامل الربح PF</span>{v(m.profitFactor >= 99 ? "∞" : m.profitFactor, m.profitFactor >= 1.5 ? "r40-up" : m.profitFactor < 1 ? "r40-dn" : "")}</div>
              <div className="r40-kv" title="أكبر هبوط في رأس المال من قمته"><span>أقصى تراجع</span>{v(`-${m.maxDrawdownPct}%`, "r40-dn")}</div>
              <div className="r40-kv" title="العائد ÷ التذبذب (مُعاير لـ 50 صفقة/سنة) — فوق 1 جيد"><span>شارب</span>{v(m.sharpeRatio)}</div>
              <div className="r40-kv" title="أقصى ربح وصلت له الصفقات في المتوسط / أقصى خسارة مؤقتة"><span>أقصى ربح / أقصى خسارة مؤقتة</span><span>{v(`+${m.avgMfePct}%`, "r40-up")} / {v(`${m.avgMaePct}%`, "r40-dn")}</span></div>
              <div className="r40-kv" title="عدد الشموع حتى تتحرك الصفقة 1R لصالحك"><span>وقت الانطلاق</span>{v(m.avgTimeToMoveBars === null ? "—" : `${m.avgTimeToMoveBars} شمعة`)}</div>
              <div className="r40-kv" title="صفقات خاسرة لم تتحرك +1% لصالحك أبداً"><span>إشارات كاذبة</span>{v(`${m.falseSignalRatePct}%`, m.falseSignalRatePct > 40 ? "r40-dn" : "")}</div>
              <div className="r40-kv" title={`درجة الاكتشاف المبكر. تُقرّب نحو 50 عندما تكون الصفقات قليلة${m.earlyDetectionRaw !== undefined ? ` (قبل التعديل: ${m.earlyDetectionRaw})` : ""}`}>
                <span>درجة الاكتشاف المبكر</span>
                <strong className={`r40-mono r40-score${small ? " is-dim" : ""}`}><bdi dir="ltr">{m.earlyDetectionScore}/100</bdi></strong>
              </div>
            </>
          )}
        </div>
      );
    };

    return (
      <div className="r40-wrap" dir="rtl">
        <div className="r40-toolbar">
          <div className="r40-controls">
            <input
              className="r40-input"
              style={{ width: 90 }}
              value={btSymbol}
              onChange={(e) => setBtSymbol(e.target.value.toUpperCase())}
              placeholder="NVDA"
            />
            <select className="r40-input" value={btRange} onChange={(e) => setBtRange(e.target.value as typeof btRange)}>
              <option value="6mo">6 أشهر</option>
              <option value="1y">سنة</option>
              <option value="2y">سنتان</option>
              <option value="5y">5 سنوات (عينة أكبر)</option>
            </select>
            <label className="r40-field"><small>حد الدرجة</small>
            <input
                className="r40-input"
                type="number"
                style={{ width: 78 }}
                value={btMinScore}
                onChange={(e) => setBtMinScore(Number(e.target.value) || 60)}
                title="حد الدرجة"
              />
            </label>
            <label className="r40-field"><small>مدة الاحتفاظ (شموع)</small>
            <input
                className="r40-input"
                type="number"
                style={{ width: 70 }}
                value={btHoldBars}
                onChange={(e) => setBtHoldBars(Number(e.target.value) || 5)}
                title="مدة الاحتفاظ"
              />
            </label>
            <label className="r40-field"><small>الانزلاق bps</small>
            <input
                className="r40-input"
                type="number"
                style={{ width: 75 }}
                value={btSlippageBps}
                onChange={(e) => setBtSlippageBps(Number(e.target.value) || 10)}
                title="الانزلاق bps"
              />
            </label>
            <button type="button" className="ui-button is-primary" disabled={btLoading} onClick={() => void runBacktest()}>
              {btLoading ? "جاري الاختبار…" : "تشغيل الاختبار التاريخي"}
            </button>
          </div>
        </div>
        {btError && <div className="r40-error">{btError}</div>}
        {btReport ? (
          <>
            <p className="r40-sub" style={{ marginBottom: 10 }}>
              <bdi dir="ltr">{btReport.symbol}</bdi> · <bdi dir="ltr">{btReport.barsTested}</bdi> شمعة · تكلفة ذهاب/إياب <bdi dir="ltr">{btReport.roundTripCostPct}%</bdi> ·{" "}
              <span title="حركات 5%+ (صعود أو هبوط) خلال مدة الاحتفاظ لم يسبقها إشارة بنفس الاتجاه في نفس الشمعة أو قبلها بشمعتين">حركات كبيرة فاتتها الإشارات: <bdi dir="ltr">{btReport.missedOpportunityRatePct}%</bdi></span>{" "}
              · <span title={btReport.lookAheadBias}>بدون نظر للمستقبل ✓</span>
            </p>
            <BacktestVerdict r={btReport} />
            <div className="r40-bt-grid">
              {metricBox("الإجمالي (Combined)", btReport.overall)}
              {metricBox("إشارات A+ / A", btReport.breakdown.aPlusAndA)}
              {metricBox("EARLY / BREAKOUT", btReport.breakdown.earlyAndBreakout)}
              {metricBox("LATE (متأخر)", btReport.breakdown.lateSignals)}
            </div>
            <h4 style={{ margin: "12px 0 6px", fontSize: 12, color: "var(--accent)" }}>
              Early Detection Benchmark — مقارنة المحركات منفردة (Ablation)
            </h4>
            <div className="r40-bt-grid">
              {metricBox("RVOL فقط", btReport.ablation.rvolOnly)}
              {metricBox("التجميع فقط", btReport.ablation.accumulationOnly)}
              {metricBox("الامتصاص فقط", btReport.ablation.absorptionOnly)}
              {metricBox("Liquidity Sweep فقط", btReport.ablation.sweepOnly)}
            </div>
            <div className="r40-box" style={{ marginTop: 10 }}>
              <h4>الأداء حسب يوم الأسبوع (Mon–Fri)</h4>
              <div className="r40-mtf-grid" style={{ gridTemplateColumns: "repeat(5, minmax(0, 1fr))" }}>
                {Object.entries(btReport.byWeekday).map(([day, m]) => (
                  <div key={day} className="r40-tp">
                    <strong>{day}</strong> · N={m.trades}
                    <div className="r40-sub">Win {m.winRatePct}% · Exp {m.expectancyPct}%</div>
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : (
          <div className="r40-empty">اختر رمز السهم واضغط «تشغيل الاختبار التاريخي» لإجراء Walk-Forward + Early Detection Benchmark.</div>
        )}
      </div>
    );
  }

  // tab === "calibration"
  const evaluated = signalLedger.filter((s) => s.outcomePct !== null);
  const cohort = (arr: typeof evaluated) => {
    if (!arr.length) return { n: 0, win: 0, avg: 0 };
    const wins = arr.filter((x) => (x.outcomePct ?? 0) > 0).length;
    const avg = arr.reduce((a, b) => a + (b.outcomePct ?? 0), 0) / arr.length;
    return { n: arr.length, win: Number(((wins / arr.length) * 100).toFixed(1)), avg: Number(avg.toFixed(2)) };
  };
  const cEarly = cohort(evaluated.filter((s) => s.earlyAccum));
  const cLate = cohort(evaluated.filter((s) => s.timing === "LATE"));
  const cCall = cohort(evaluated.filter((s) => s.direction === "CALL"));
  const cPut = cohort(evaluated.filter((s) => s.direction === "PUT"));

  return (
    <div className="r40-wrap" dir="rtl">
      <div className="r40-toolbar">
        <strong>سجل الإشارات، المعايرة التكيفية Out-of-Sample، وإعدادات المخاطرة</strong>
        <div className="r40-controls">
          <label className="r40-check">
            <input type="checkbox" checked={adaptiveEnabled} onChange={(e) => setAdaptiveEnabled(e.target.checked)} />
            <span>تفعيل التكيف</span>
          </label>
          <button type="button" className="ui-button" disabled={oosLoading} onClick={() => void runOosValidation(btSymbol || "NVDA")}>
            {oosLoading ? "فحص OOS…" : "اختبار Out-of-Sample"}
          </button>
          <button
            type="button"
            className="ui-button is-primary"
            disabled={!adaptiveEnabled || !calibration.ready}
            onClick={() => applyWeights(calibration.suggested, "تطبيق أوزان معايرة بعد الفحص")}
          >
            تطبيق الأوزان المقترحة
          </button>
          <button type="button" className="ui-button" onClick={resetWeights}>
            استعادة الافتراضي
          </button>
        </div>
      </div>
      <p className="r40-sub" style={{ marginBottom: 10 }}>{calibration.noteAr}</p>
      {oosReport && (
        <div className="r40-box" style={{ marginBottom: 10 }}>
          <h4>نتيجة فحص Out-of-Sample ({oosReport.symbol} · IS {oosReport.inSampleBars} / OOS {oosReport.outOfSampleBars})</h4>
          <div className="r40-kv">
            <span>الأساسي (Default OOS)</span>
            <span className="r40-mono">N={oosReport.baselineOos.trades} · Win {oosReport.baselineOos.winRatePct}% · Exp {oosReport.baselineOos.expectancyPct}% · DD {oosReport.baselineOos.maxDrawdownPct}%</span>
          </div>
          <div className="r40-kv">
            <span>المقترح (Candidate OOS)</span>
            <span className="r40-mono">N={oosReport.candidateOos.trades} · Win {oosReport.candidateOos.winRatePct}% · Exp {oosReport.candidateOos.expectancyPct}% · DD {oosReport.candidateOos.maxDrawdownPct}%</span>
          </div>
          <div className={oosReport.improved ? "r40-up" : "r40-dn"} style={{ fontSize: 11, marginTop: 4 }}>{oosReport.verdictAr}</div>
        </div>
      )}

      <div className="r40-detail-grid">
        <div className="r40-box">
          <h4>إعدادات إدارة رأس المال (#19)</h4>
          <div className="r40-kv">
            <span>رأس المال ($)</span>
            <input
              className="r40-input"
              type="number"
              style={{ width: 95 }}
              value={riskCfg.accountEquity}
              onChange={(e) => riskCfg.updateRisk({ accountEquity: Math.max(500, Number(e.target.value) || 25000) })}
            />
          </div>
          <div className="r40-kv">
            <span>مخاطرة الصفقة (%)</span>
            <input
              className="r40-input"
              type="number"
              step="0.25"
              style={{ width: 80 }}
              value={riskCfg.riskPerTradePct}
              onChange={(e) => riskCfg.updateRisk({ riskPerTradePct: Math.max(0.25, Math.min(5, Number(e.target.value) || 1)) })}
            />
          </div>
          <div className="r40-kv">
            <span>أقصى خسارة يومية (%)</span>
            <input
              className="r40-input"
              type="number"
              step="0.5"
              style={{ width: 80 }}
              value={riskCfg.maxDailyLossPct}
              onChange={(e) => riskCfg.updateRisk({ maxDailyLossPct: Math.max(0.5, Math.min(10, Number(e.target.value) || 3)) })}
            />
          </div>
          <div className="r40-kv">
            <span>أقصى صفقات مفتوحة / بالقطاع</span>
            <span className="r40-mono">{riskCfg.maxOpenPositions} / {riskCfg.maxSectorPositions}</span>
          </div>
          <h4 style={{ marginTop: 10 }}>أداء الشرائح (Cohorts)</h4>
          <div className="r40-kv"><span>التجميع المبكر</span><span className="r40-mono">N={cEarly.n} · Win {cEarly.win}% · Avg {cEarly.avg}%</span></div>
          <div className="r40-kv"><span>إشارات متأخرة (LATE)</span><span className="r40-mono">N={cLate.n} · Win {cLate.win}% · Avg {cLate.avg}%</span></div>
          <div className="r40-kv"><span>CALL / PUT</span><span className="r40-mono">{cCall.win}% / {cPut.win}%</span></div>
        </div>

        <div className="r40-box">
          <h4>الأوزان الحالية مقابل المقترحة (100 نقطة)</h4>
          {(Object.keys(DEFAULT_WEIGHTS_40) as Array<keyof ScoreWeights40>).map((k) => (
            <div key={k} className="r40-kv">
              <span>{k}</span>
              <span className="r40-mono">
                {weights[k]} → <b className="r40-up">{calibration.suggested[k]}</b>
              </span>
            </div>
          ))}
          <h4 style={{ marginTop: 10 }}>سجل التعديلات والرجوع (Rollback)</h4>
          {calibrationHistory.length === 0 ? (
            <div className="r40-sub">لا توجد تعديلات أوزان مسجلة بعد.</div>
          ) : (
            calibrationHistory.slice(0, 4).map((v) => (
              <div key={v.id} className="r40-kv">
                <span>{v.noteAr} <small className="r40-sub">({new Date(v.ts).toLocaleDateString("en-CA")})</small></span>
                <button type="button" className="ui-button" style={{ padding: "2px 6px", fontSize: 10 }} onClick={() => rollbackCalibration(v.id)}>
                  تراجع
                </button>
              </div>
            ))
          )}
        </div>

        <div className="r40-box">
          <h4>مراقب النظام Watchdog (#28) وخطط البيانات</h4>
          <div className="r40-kv"><span>حالة النظام</span><strong>{watchdog.badge}</strong></div>
          <div className="r40-kv">
            <span>متوسط التأخير / الأخطاء</span>
            <span className="r40-mono">{watchdog.avgLatencyMs != null ? `${watchdog.avgLatencyMs}ms` : "—"} · {watchdog.errorRatePct}%</span>
          </div>
          <div className="r40-kv"><span>سجل الانقطاعات</span><span className="r40-mono">{outageLog.length}</span></div>
          <h4 style={{ marginTop: 10 }}>خطة مصادر البيانات (Phase 10)</h4>
          {DATA_ROADMAP.map((row) => (
            <div key={row.stage} className="r40-kv">
              <span>{row.stage} <small className="r40-sub">({row.cost})</small></span>
              <span className="r40-tag state">{row.status}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}


/** Plain-language reading of a backtest: sample size, edge after costs, risk, and missed moves. */
function BacktestVerdict({ r }: { r: BacktestReport40 }) {
  const o = r.overall;
  const notes: Array<{ tone: "good" | "bad" | "warn"; text: string }> = [];
  if (o.trades < 20) notes.push({ tone: "warn", text: `${o.trades} صفقة فقط — عينة صغيرة لا يُبنى عليها قرار. جرّب «5 سنوات» أو خفّض حد الدرجة لترى صفقات أكثر.` });
  if (o.trades > 0) {
    if (o.expectancyPct > 0 && o.profitFactor >= 1.3) notes.push({ tone: "good", text: `متوسط الصفقة +${o.expectancyPct}% بعد التكاليف ومعامل ربح ${o.profitFactor >= 99 ? "∞" : o.profitFactor} — أفضلية إيجابية.` });
    else if (o.expectancyPct > 0) notes.push({ tone: "warn", text: `متوسط الصفقة +${o.expectancyPct}% لكن معامل الربح ${o.profitFactor} — الأفضلية ضعيفة وقد تختفي مع تكاليف أعلى.` });
    else notes.push({ tone: "bad", text: `متوسط الصفقة ${o.expectancyPct}% بعد التكاليف — خاسرة على هذه الفترة بهذه الإعدادات.` });
    if (o.maxDrawdownPct >= 15) notes.push({ tone: "bad", text: `أقصى تراجع ${o.maxDrawdownPct}% — مرتفع مقارنة بعدد الصفقات.` });
    if (o.falseSignalRatePct >= 40) notes.push({ tone: "bad", text: `${o.falseSignalRatePct}% من الصفقات إشارات كاذبة (خسرت ولم تتحرك +1% لصالحك).` });
  }
  const b = r.breakdown;
  if (b.earlyAndBreakout.trades >= 3 && b.lateSignals.trades >= 2 && b.earlyAndBreakout.expectancyPct > b.lateSignals.expectancyPct)
    notes.push({ tone: "good", text: "الإشارات المبكرة أفضل من المتأخرة — ادخل مبكراً ولا تطارد." });
  if (r.missedOpportunityRatePct >= 80) notes.push({ tone: "warn", text: `فاتت ${r.missedOpportunityRatePct}% من الحركات الكبيرة (5%+) — الإعدادات صارمة؛ خفض حد الدرجة يلتقط أكثر لكن بإشارات كاذبة أكثر.` });
  const ab = Object.entries({ "RVOL": r.ablation.rvolOnly, "التجميع": r.ablation.accumulationOnly, "الامتصاص": r.ablation.absorptionOnly, "Liquidity Sweep": r.ablation.sweepOnly })
    .filter(([, m]) => m.trades >= 5)
    .sort((x, y) => y[1].expectancyPct - x[1].expectancyPct)[0];
  if (ab && ab[1].expectancyPct > 0) notes.push({ tone: "good", text: `أقوى محرك منفرد: ${ab[0]} (${ab[1].trades} صفقات، متوسط +${ab[1].expectancyPct}%).` });
  return (
    <div className="r40-verdict">
      <strong>القراءة</strong>
      <ul>{notes.map((n, i) => <li key={i} className={`is-${n.tone}`}>{n.text}</li>)}</ul>
      <small>اختبار على شموع يومية مع دخول عند افتتاح الشمعة التالية وخصم التكاليف. النتائج السابقة لا تضمن المستقبل.</small>
    </div>
  );
}
