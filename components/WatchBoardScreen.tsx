"use client";

import React, { useState } from "react";
import { useWatchBoard } from "@/hooks/useWatchBoard";
import { useWatchBoardStore, WARMUP_TARGET, DEFAULT_WATCH_SYMBOLS } from "@/lib/store/watchBoardStore";
import { watchDetailHref } from "@/hooks/useBootFromUrl";
import { useSessionStore } from "@/lib/session/SessionContext";
import { useUIStore } from "@/lib/store/uiStore";
import { STOCK_SYMBOLS } from "@/lib/config/venues";
import { AssetLogo } from "@/components/AssetLogo";
import { Icon } from "@/components/ui/Icons";
import type { WatchCardState } from "@/lib/engine/watchSnapshot";
import type { SituationTone } from "@/lib/engine/watchSituation";
import type { Timeframe } from "@/lib/types/market";
import Radar40Workbench, { type Radar40SubTab } from "@/components/Radar40Workbench";
import WatchSummaryTable from "@/components/WatchSummaryTable";
import { useWatchdogStore } from "@/lib/store/watchdogStore";
import { detectUsMarketSession } from "@/lib/engine/v4/dataQuality";

function sideClass(side: "buy" | "sell" | "none" | SituationTone): string {
  if (side === "buy") return "side-buy";
  if (side === "sell") return "side-sell";
  if (side === "warn") return "side-warn";
  return "side-none";
}

function openInNewTab(symbol: string, timeframe: Timeframe) {
  const href = watchDetailHref(symbol, timeframe);
  window.open(href, "_blank", "noopener,noreferrer");
}

function WatchCard({
  card,
  timeframe,
  onChangeSymbol,
}: {
  card: WatchCardState;
  timeframe: Timeframe;
  onChangeSymbol: (sym: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const up = (card.changePct ?? 0) >= 0;
  const href = watchDetailHref(card.symbol, timeframe);
  const warmupReady = card.barCount >= WARMUP_TARGET;
  const armed = card.smartArmed || card.crashArmed || card.preArmed;
  const toneClass = sideClass(card.situationTone);

  return (
    <article
      className={`watch-card watch-card-dense ${toneClass}${armed ? " is-armed" : ""}`}
      onClick={() => !editing && openInNewTab(card.symbol, timeframe)}
      onKeyDown={(e) => {
        if (editing) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openInNewTab(card.symbol, timeframe);
        }
      }}
      role="link"
      tabIndex={0}
      aria-label={`${card.symbol} ${card.situation} ${card.situationPct}%`}
    >
      <header className="watch-card-head">
        <AssetLogo symbol={card.symbol} size={22} />
        <div className="watch-card-title">
          {editing ? (
            <select
              className="watch-card-select"
              value={card.symbol}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => {
                onChangeSymbol(e.target.value);
                setEditing(false);
              }}
              onBlur={() => setEditing(false)}
              autoFocus
            >
              {Array.from(new Set([...DEFAULT_WATCH_SYMBOLS, ...STOCK_SYMBOLS, card.symbol])).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          ) : (
            <strong
              onClick={(e) => {
                e.stopPropagation();
                setEditing(true);
              }}
              title="تغيير الرمز"
            >
              {card.symbol}
            </strong>
          )}
          <span className={`watch-chg ${up ? "up" : "down"}`}>
            {card.changePct == null ? "—" : `${up ? "+" : ""}${card.changePct.toFixed(2)}%`}
          </span>
        </div>
        <div className="watch-card-price-mini">
          {card.price == null ? "—" : card.price.toLocaleString(undefined, { maximumFractionDigits: 2 })}
        </div>
      </header>

      <div className={`watch-situation ${toneClass}`} dir="rtl" title={card.situationDetail}>
        <strong>{card.situation}</strong>
        <em>
          {card.radar40 ? `${card.radar40.score}/100 · ${card.radar40.signalTag}` : `${card.situationPct}%`}
        </em>
      </div>

      <div className="watch-dual-meter" title={`صعود ${card.upProb}% · هبوط ${card.downProb}% · تذبذب ${card.chopProb}%`}>
        <i className="up" style={{ width: `${card.upProb}%` }} />
        <i className="down" style={{ width: `${card.downProb}%` }} />
        <i className="chop" style={{ width: `${card.chopProb}%` }} />
      </div>

      <div className="watch-state-chips" dir="ltr">
        {(card.stateChips.length
          ? card.stateChips
          : [
              { key: "sm", text: `SM ${card.smartReadiness}%`, tone: "neutral" as const },
              { key: "cr", text: `CR ${card.crashRisk}%`, tone: "neutral" as const },
              { key: "pre", text: `PR ${card.preReadiness}%`, tone: "neutral" as const },
              { key: "pp", text: `PP ${card.pivotScore}%`, tone: "neutral" as const },
              { key: "vi", text: `VI ${card.visionScore}%`, tone: "neutral" as const },
            ]
        ).map((chip) => (
          <span key={chip.key} className={`watch-chip ${sideClass(chip.tone)}`}>
            {chip.text}
          </span>
        ))}
      </div>

      <p className="watch-card-summary" dir="rtl">
        {card.situationDetail || card.summary}
      </p>
      <footer className="watch-card-foot">
        <span>
          {timeframe}
          {!warmupReady ? ` · تسخين ${card.barCount}/${WARMUP_TARGET}` : ""}
        </span>
        <a
          className="watch-card-detail"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          title={`${card.symbol} · ${timeframe}`}
        >
          تفاصيل <Icon.Expand />
        </a>
      </footer>
    </article>
  );
}

/** Full 20-stock monitor — every cell shows abbreviated engines + situation %. */
export default function WatchBoardScreen() {
  const { cards, refreshing, refresh } = useWatchBoard();
  const [ranked, setRanked] = useState(false);
  const watchdog = useWatchdogStore((s) => s.report);
  const sessionInfo = detectUsMarketSession();
  const [view, setView] = useState<"summary" | "grid" | Radar40SubTab>("summary");
  const setSlot = useWatchBoardStore((s) => s.setSlot);
  const resetDefaults = useWatchBoardStore((s) => s.resetDefaults);
  const timeframe = useSessionStore((s) => s.timeframe);
  const waveFullscreen = useUIStore((s) => s.waveFullscreen);
  const setWaveFullscreen = useUIStore((s) => s.setWaveFullscreen);

  const hot = cards.filter(
    (c) =>
      c.situationTone === "buy" ||
      c.situationTone === "sell" ||
      c.smartArmed ||
      c.crashArmed ||
      c.preArmed ||
      (c.radar40 != null && c.radar40.score >= 75),
  ).length;
  const visibleCards = ranked
    ? cards.map((card, slotIndex) => ({ card, slotIndex })).sort((a, b) => {
        const aArmed = Number(a.card.smartArmed || a.card.crashArmed || a.card.preArmed);
        const bArmed = Number(b.card.smartArmed || b.card.crashArmed || b.card.preArmed);
        return bArmed - aArmed || (b.card.radar40?.score ?? 0) - (a.card.radar40?.score ?? 0) || b.card.situationPct - a.card.situationPct || b.card.visionScore - a.card.visionScore;
      })
    : cards.map((card, slotIndex) => ({ card, slotIndex }));
  const earlyCount = cards.filter((c) => c.radar40?.accumulation.isEarlyAccumulation).length;

  return (
    <section
      className={`watch-board watch-board-20${waveFullscreen ? " is-full" : ""}`}
      aria-label={`مراقبة ${cards.length} سهم`}
    >
      <header className="watch-board-bar">
        <div className="watch-board-title">
          <Icon.Rows />
          <strong>رادار المراقبة · Radar 4.0</strong>
          <span title="درجات الاتجاه احتمالات خوارزمية مشتقة من المؤشرات وليست نسبة نجاح تاريخية">
            {cards.length} سهم · {timeframe} · نشط {hot} · تجميع مبكر {earlyCount} · {watchdog.badge} · {sessionInfo.labelAr} · درجات تقديرية
          </span>
        </div>
        <div className="watch-board-actions">
          <button type="button" className={`ui-button ${ranked ? "is-primary" : ""}`} onClick={() => setRanked((v) => !v)} title="ترتيب الأسهم حسب قوة الحالة وتفعيل الإشارات">
            {ranked ? "ترتيب حسب القائمة" : "الأقوى أولًا"}
          </button>
          <div className="r40-tabs" role="tablist" aria-label="أوضاع رادار 4.0">
            <button type="button" className={`ui-button ${view === "summary" ? "is-primary" : ""}`} onClick={() => setView("summary")}>ملخص الصفوف</button>
            <button type="button" className={`ui-button ${view === "grid" ? "is-primary" : ""}`} onClick={() => setView("grid")}>شبكة البطاقات</button>
            <button type="button" className={`ui-button ${view === "radar" ? "is-primary" : ""}`} onClick={() => setView("radar")}>رادار 4.0</button>
            <button type="button" className={`ui-button ${view === "options" ? "is-primary" : ""}`} onClick={() => setView("options")}>سلسلة الخيارات (Yahoo)</button>
            <button type="button" className={`ui-button ${view === "alerts" ? "is-primary" : ""}`} onClick={() => setView("alerts")}>تنبيهات الحالة</button>
            <button type="button" className={`ui-button ${view === "backtest" ? "is-primary" : ""}`} onClick={() => setView("backtest")}>اختبار تاريخي</button>
            <button type="button" className={`ui-button ${view === "calibration" ? "is-primary" : ""}`} onClick={() => setView("calibration")}>معايرة ومخاطرة</button>
          </div>
          <button type="button" className="ui-button" onClick={resetDefaults} title="إعادة الافتراضي">
            افتراضي
          </button>
          <button
            type="button"
            className={`ui-button ${waveFullscreen ? "is-primary" : ""}`}
            onClick={() => setWaveFullscreen(!waveFullscreen)}
            title={waveFullscreen ? "تصغير" : "شاشة كاملة"}
          >
            {waveFullscreen ? <Icon.Collapse /> : <Icon.Expand />}
            {waveFullscreen ? "تصغير" : "شاشة كاملة"}
          </button>
          <button
            type="button"
            className={`ui-button ${refreshing ? "is-primary" : ""}`}
            onClick={refresh}
            disabled={refreshing}
          >
            {refreshing ? "تحديث…" : "تحديث"}
          </button>
        </div>
      </header>
      {view === "summary" ? (
        <WatchSummaryTable cards={cards} />
      ) : view === "grid" ? (
        <div className="watch-board-grid watch-board-grid-20" style={cards.length > 20 ? { gridTemplateRows: `repeat(${Math.ceil(cards.length / 5)}, minmax(150px, 1fr))` } : undefined}>
          {visibleCards.map(({ card, slotIndex }) => (
            <WatchCard
              key={`${card.symbol}-${slotIndex}`}
              card={card}
              timeframe={timeframe}
              onChangeSymbol={(sym) => setSlot(slotIndex, sym)}
            />
          ))}
        </div>
      ) : (
        <Radar40Workbench tab={view} cards={cards} timeframe={timeframe} onSelectTab={(next) => setView(next)} />
      )}
    </section>
  );
}
