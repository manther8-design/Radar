"use client";

import React from "react";
import { useAlertStore } from "@/lib/store/alertStore";
import { useSessionStore } from "@/lib/session/SessionContext";
import { formatPriceValue, priceDecimals } from "@/lib/format";
import type { SignalHorizon } from "@/lib/engine/alerts";
import { Icon } from "@/components/ui/Icons";
import { Segmented } from "@/components/ui/Primitives";

/** Live call strip — Wave arbiter, swing, or scalp. */
export default function SignalBanner() {
  const scalpOn = useAlertStore((s) => s.settings.rules.tradeSignal);
  const swingOn = useAlertStore((s) => s.settings.rules.swingSignal);
  const crashOn = useAlertStore((s) => s.settings.rules.crashCatch);
  const preOn = useAlertStore((s) => s.settings.rules.preWave);
  const smartOn = useAlertStore((s) => s.settings.rules.smartMoney);
  const horizon = useAlertStore((s) => s.settings.signalHorizon);
  const setSetting = useAlertStore((s) => s.setSetting);
  const scalp = useAlertStore((s) => s.liveSignal);
  const swing = useAlertStore((s) => s.liveSwingSignal);
  const arb = useAlertStore((s) => s.liveArbiter);
  const odds = useAlertStore((s) => s.liveTrendOdds);
  const gate = useAlertStore((s) => s.liveQualityGate);
  const symbol = useSessionStore((s) => s.symbol);
  const tickSize = useSessionStore((s) => s.tickSize);

  const waveOn = crashOn || preOn || smartOn;
  if (!scalpOn && !swingOn && !waveOn) return null;

  const activeHorizon: SignalHorizon =
    horizon === "wave" && waveOn
      ? "wave"
      : horizon === "swing" && swingOn
        ? "swing"
        : scalpOn
          ? "scalp"
          : swingOn
            ? "swing"
            : "wave";

  // Wave: sticky odds first — WAIT on chop / quality gate to stop flip-flops
  const qualityWait = gate.blockDiscretionary && arb.source !== "crashCatch" && arb.source !== "forceFlow";
  const waveBias =
    qualityWait
      ? ("wait" as const)
      : odds.lean === "up" && odds.confidence >= 45
        ? ("buy" as const)
        : odds.lean === "down" && odds.confidence >= 45
          ? ("sell" as const)
          : arb.confidence >= 75 && odds.chopProb < 32 && arb.bias !== "wait"
            ? arb.bias
            : ("wait" as const);
  const wavePct =
    waveBias === "wait" && qualityWait
      ? odds.chopProb
      : odds.lean === "up"
        ? odds.upProb
        : odds.lean === "down"
          ? odds.downProb
          : odds.chopProb;

  const signal =
    activeHorizon === "wave"
      ? {
          bias: waveBias,
          score: Math.round((waveBias !== "wait" ? Math.max(odds.confidence, arb.confidence) : odds.confidence) / 20),
          reasons: [
            qualityWait ? gate.summary : odds.summary,
            arb.conflict ? `تعارض محركات: ${arb.suppressed.join(", ")}` : "",
            gate.htf.confirm !== "wait" ? `HTF ${gate.htf.confirm}` : "",
          ].filter(Boolean),
          price: scalp.price ?? swing.price,
          vwap: scalp.vwap ?? swing.vwap,
          holdHint: qualityWait
            ? gate.summary
            : `${odds.leanLabel} · ${arb.source}`,
        }
      : activeHorizon === "swing"
        ? swing
        : scalp;

  const price =
    signal.price != null
      ? formatPriceValue(signal.price, priceDecimals(tickSize, signal.price))
      : "—";
  const vwap =
    signal.vwap != null
      ? formatPriceValue(signal.vwap, priceDecimals(tickSize, signal.vwap))
      : "—";
  const label =
    signal.bias === "buy" ? "BUY" : signal.bias === "sell" ? "SELL" : "WAIT";
  const mode =
    activeHorizon === "wave" ? "WAVE" : activeHorizon === "swing" ? "SWING" : "SCALP";
  const hint =
    signal.holdHint ??
    (signal.bias === "buy"
      ? "Confluence favors long"
      : signal.bias === "sell"
        ? "Confluence favors short"
        : "Waiting for agreeing factors");

  return (
    <section
      className={`signal-banner bias-${signal.bias}${arb.conflict && activeHorizon === "wave" ? " is-conflict" : ""}`}
      aria-live="polite"
      aria-label={`${mode} trade signal ${label}`}
      title={hint}
    >
      <Segmented
        size="xs"
        value={activeHorizon}
        onChange={(v) => setSetting("signalHorizon", v)}
        options={[
          ...(waveOn ? [{ value: "wave" as const, label: "Wave", title: "Arbiter: Crash / Pre / Vision" }] : []),
          ...(swingOn ? [{ value: "swing" as const, label: "Swing", title: "Session / longer hold" }] : []),
          ...(scalpOn ? [{ value: "scalp" as const, label: "Scalp", title: "Short-term tape signal" }] : []),
        ]}
        ariaLabel="Signal horizon"
      />
      <span className="signal-badge" aria-hidden>
        {signal.bias === "buy" ? (
          <Icon.ArrowUp />
        ) : signal.bias === "sell" ? (
          <Icon.ArrowDown />
        ) : (
          <Icon.Crosshair />
        )}
        {mode} {label}
      </span>
      <strong className="signal-symbol">{symbol}</strong>
      <span className="signal-score">
        {activeHorizon === "wave"
          ? `${wavePct}% ${odds.lean === "up" ? "↑" : odds.lean === "down" ? "↓" : "∿"}`
          : `${signal.score}/5`}
      </span>
      <span className="signal-reasons" dir="rtl">
        {[...new Set([...signal.reasons.slice(0, 3), signal.holdHint].filter(Boolean))].join(" · ") || hint}
      </span>
      <span className="signal-meta">
        px {price}
        <em>·</em>
        VWAP {vwap}
      </span>
    </section>
  );
}
