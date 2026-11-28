"use client";

import React from "react";
import { useSessionStore } from "@/lib/session/SessionContext";
import { useTradeStore } from "@/lib/store/tradeStore";
import { useAlertStore } from "@/lib/store/alertStore";
import { averageTrueRange } from "@/lib/engine/analytics";
import { formatPriceValue, priceDecimals } from "@/lib/format";
import { unrealizedR } from "@/lib/engine/tradePlan";
import { Icon } from "@/components/ui/Icons";

export default function TradePlanPanel() {
  const symbol = useSessionStore((s) => s.symbol);
  const tickSize = useSessionStore((s) => s.tickSize);
  const candles = useSessionStore((s) => s.candles);
  const ticker = useSessionStore((s) => s.ticker);
  const session = useSessionStore((s) => s.session);
  const active = useTradeStore((s) => s.active);
  const history = useTradeStore((s) => s.history);
  const autoOpen = useTradeStore((s) => s.autoOpenFromSignal);
  const openPlan = useTradeStore((s) => s.openPlan);
  const closeActive = useTradeStore((s) => s.closeActive);
  const setAutoOpen = useTradeStore((s) => s.setAutoOpenFromSignal);
  const swing = useAlertStore((s) => s.liveSwingSignal);
  const scalp = useAlertStore((s) => s.liveSignal);
  const horizon = useAlertStore((s) => s.settings.signalHorizon);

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

  const rNow = active && price != null ? unrealizedR(active, price) : null;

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
            {active.targets.map((t) => (
              <Level
                key={t.index}
                label={t.label}
                value={fmt(t.price)}
                tone="buy"
                sub={`${t.rr}R`}
                done={t.hit}
              />
            ))}
          </div>

          <div className="trade-plan-note">
            {active.stopMovedToBe
              ? "Stop moved to breakeven after TP1 — trails to prior TP on later targets."
              : "Waiting for TP1 to move stop to entry (breakeven)."}
            {active.note ? ` · ${active.note}` : ""}
          </div>
        </div>
      )}

      {history.length > 0 && !active && (
        <div className="trade-history">
          Last:{" "}
          <span className={`tone-${history[0].side === "buy" ? "buy" : "sell"}`}>
            {history[0].side.toUpperCase()}
          </span>{" "}
          {history[0].symbol} · {history[0].closeReason ?? "—"} ·{" "}
          {history[0].targets.filter((t) => t.hit).length}/5 TP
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
}: {
  label: string;
  value: string;
  tone: "buy" | "sell" | "neutral";
  sub?: string;
  done?: boolean;
}) {
  return (
    <div className={`trade-level tone-${tone} ${done ? "is-done" : ""}`}>
      <span className="trade-level-label">
        {done ? "✓ " : ""}
        {label}
      </span>
      <strong className="trade-level-value">{value}</strong>
      {sub && <small>{sub}</small>}
    </div>
  );
}
