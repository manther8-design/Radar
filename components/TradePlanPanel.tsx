"use client";

import React from "react";
import { useSessionStore } from "@/lib/session/SessionContext";
import { useTradeStore } from "@/lib/store/tradeStore";
import { useAlertStore } from "@/lib/store/alertStore";
import { averageTrueRange } from "@/lib/engine/analytics";
import { formatPriceValue, priceDecimals } from "@/lib/format";
import { unrealizedR } from "@/lib/engine/tradePlan";
import { Icon } from "@/components/ui/Icons";
import { estimateTargetEta, targetProgress } from "@/lib/engine/targetEta";

export default function TradePlanPanel() {
  const symbol = useSessionStore((s) => s.symbol);
  const tickSize = useSessionStore((s) => s.tickSize);
  const candles = useSessionStore((s) => s.candles);
  const ticker = useSessionStore((s) => s.ticker);
  const session = useSessionStore((s) => s.session);
  const active = useTradeStore((s) => s.active);
  const history = useTradeStore((s) => s.history);
  // Only this symbol's last trade (a BTCUSDT trade under NVDA was confusing).
  const lastHere = history.find((h) => h.symbol.toUpperCase() === symbol.toUpperCase()) ?? null;
  const autoOpen = useTradeStore((s) => s.autoOpenFromSignal);
  const openPlan = useTradeStore((s) => s.openPlan);
  const closeActive = useTradeStore((s) => s.closeActive);
  const setAutoOpen = useTradeStore((s) => s.setAutoOpenFromSignal);
  const swing = useAlertStore((s) => s.liveSwingSignal);
  const scalp = useAlertStore((s) => s.liveSignal);
  const horizon = useAlertStore((s) => s.settings.signalHorizon);
  const trendLean = useAlertStore((s) => s.liveTrendOdds.lean);
  const timeframe = useSessionStore((s) => s.timeframe);

  const price = ticker?.price ?? session?.last ?? null;
  const decimals = priceDecimals(tickSize, price ?? 0);
  const fmt = (v: number) => formatPriceValue(v, decimals);
  const atr = averageTrueRange(candles, 14);
  const signal = horizon === "swing" ? swing : scalp;

  const open = (side: "buy" | "sell", source: "manual" | "scalp" | "swing") => {
    if (price == null) return;
    openPlan({
      symbol,
      side,
      entry: price,
      tickSize,
      atr,
      source,
      note:
        source === "manual"
          ? "Manual entry"
          : signal.reasons.slice(0, 3).join(" · ") || `${source} signal`,
    });
  };

  const activeMatchesSymbol = active?.symbol === symbol;
  const activePrice = activeMatchesSymbol ? price : null;
  const rNow = active && activePrice != null ? unrealizedR(active, activePrice) : null;

  return (
    <section className="trade-plan" aria-label="Trade plan">
      <div className="trade-plan-toolbar">
        <strong className="trade-plan-title">
          <Icon.Crosshair /> Trade plan
        </strong>
        <div className="trade-plan-actions">
          <button type="button" className="ui-button trade-buy" disabled={price == null} onClick={() => open("buy", "manual")}>
            Long
          </button>
          <button type="button" className="ui-button trade-sell" disabled={price == null} onClick={() => open("sell", "manual")}>
            Short
          </button>
          {signal.bias !== "wait" && (
            <button
              type="button"
              className={`ui-button is-primary ${signal.bias === "buy" ? "trade-buy" : "trade-sell"}`}
              disabled={price == null}
              onClick={() => open(signal.bias === "buy" ? "buy" : "sell", horizon === "swing" ? "swing" : "scalp")}
              title={`Open from ${horizon} ${signal.bias.toUpperCase()} ${signal.score}/5`}
            >
              Use {horizon} {signal.bias.toUpperCase()}
            </button>
          )}
          <label className="trade-auto" title="Automatically open a plan when Swing flips to BUY/SELL">
            <input type="checkbox" checked={autoOpen} onChange={(e) => setAutoOpen(e.target.checked)} />
            Auto swing
          </label>
        </div>
      </div>

      {!active && (
        <div className="trade-plan-empty">
          No open trade — Long/Short locks entry, stop, and TP1–TP5. Stop moves to entry after TP1.
          {price != null && <span> · px {fmt(price)}{atr ? ` · ATR ${fmt(atr)}` : ""}</span>}
        </div>
      )}

      {active && (
        <div className={`trade-plan-card side-${active.side}`}>
          <div className="trade-plan-head">
            <span className={`trade-side-pill`}>{active.side === "buy" ? "LONG" : "SHORT"}</span>
            <strong>{active.symbol}</strong>
            <span className="trade-source">{active.source}</span>
            {rNow != null && (
              <span className={`trade-r ${rNow >= 0 ? "is-up" : "is-down"}`}>
                {rNow >= 0 ? "+" : ""}
                {rNow.toFixed(2)}R
              </span>
            )}
            <button type="button" className="ui-button" onClick={closeActive}>
              Close
            </button>
          </div>

          <div className="trade-plan-levels">
            <Level label="Entry" value={fmt(active.entry)} tone="neutral" />
            <Level
              label={active.stopMovedToBe ? "Stop · BE" : "Stop"}
              value={fmt(active.stop)}
              tone="sell"
              sub={active.stopMovedToBe ? (active.trailedTo > 0 ? `trail TP${active.trailedTo}` : "moved @ TP1") : `init ${fmt(active.initialStop)}`}
            />
            {active.targets.map((t) => {
              const progress = activePrice == null ? undefined : targetProgress(active.entry, activePrice, t.price, active.side);
              const eta = activePrice == null ? null : estimateTargetEta({
                currentPrice: activePrice,
                targetPrice: t.price,
                atr,
                timeframe,
                side: active.side,
                trend: trendLean,
              });
              return (
                <Level
                  key={t.index}
                  label={t.label}
                  value={fmt(t.price)}
                  tone="buy"
                  sub={progress == null ? `${t.rr}R` : `${t.rr}R · ${Math.round(progress)}%`}
                  eta={eta?.label}
                  progress={progress}
                  done={t.hit}
                />
              );
            })}
          </div>

          <div className="trade-plan-note">
            {active.stopMovedToBe
              ? "Stop moved to breakeven after TP1 — trails to prior TP on later targets."
              : "Waiting for TP1 to move stop to entry (breakeven)."}
            {!activeMatchesSymbol ? ` · اختر ${active.symbol} لعرض مراقبة السعر والوقت المتوقع (الصفقة لا تتأثر بسعر رمز آخر).` : ""}
            {active.note ? ` · ${active.note}` : ""}
          </div>
        </div>
      )}

      {lastHere && !active && (
        <div className="trade-history">
          Last:{" "}
          <span className={`tone-${lastHere.side === "buy" ? "buy" : "sell"}`}>
            {lastHere.side.toUpperCase()}
          </span>{" "}
          {lastHere.symbol} · {lastHere.closeReason ?? "—"} ·{" "}
          {lastHere.targets.filter((t) => t.hit).length}/5 TP
        </div>
      )}
    </section>
  );
}

function Level({
  label,
  value,
  tone,
  sub,
  done,
  eta,
  progress,
}: {
  label: string;
  value: string;
  tone: "buy" | "sell" | "neutral";
  sub?: string;
  done?: boolean;
  eta?: string;
  progress?: number;
}) {
  return (
    <div className={`trade-level tone-${tone} ${done ? "is-done" : ""}`}>
      <span className="trade-level-label">
        {done ? "✓ " : ""}
        {label}
      </span>
      <strong className="trade-level-value">{value}</strong>
      {sub && <small>{sub}</small>}
      {eta && <small className="trade-level-eta">{eta}</small>}
      {progress != null && <span className="trade-target-progress" aria-label={`تقدم الهدف ${Math.round(progress)}%`}><i style={{ width: `${Math.max(0, Math.min(100, progress))}%` }} /></span>}
    </div>
  );
}
