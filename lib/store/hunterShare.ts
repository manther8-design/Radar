"use client";
/**
 * Cross-tab share of the options hunter's per-underlying summary (v4.15).
 * The radar runs in its own tab (/options); the main terminal's Watch 20 table
 * still shows the options column by listening on a BroadcastChannel.
 * Only small summaries travel (heat per underlying + underlying flows).
 */
import { create } from "zustand";
import type { UnderlyingHeat } from "@/lib/options/heat";
import type { UnderlyingFlowSummary } from "@/lib/marketdata/underlyingFlowBook";

const CHANNEL = "sof-hunter-share-v1";
/** Shared data older than this is ignored (the radar tab was closed or stopped). */
export const SHARE_TTL_MS = 3 * 60_000;

interface ShareMsg { at: number; heat: UnderlyingHeat[]; flows: Record<string, UnderlyingFlowSummary | null> }
interface ShareState extends ShareMsg { set: (m: ShareMsg) => void }

export const useHunterShare = create<ShareState>((set) => ({ at: 0, heat: [], flows: {}, set: (m) => set(m) }));

let rx: BroadcastChannel | null = null;
/** Main tab: start listening (idempotent). */
export function listenHunterShare(): () => void {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined" || rx) return () => undefined;
  rx = new BroadcastChannel(CHANNEL);
  rx.onmessage = (e: MessageEvent<ShareMsg>) => {
    if (e.data && typeof e.data.at === "number") useHunterShare.getState().set(e.data);
  };
  return () => { rx?.close(); rx = null; };
}

let tx: BroadcastChannel | null = null;
/** Radar tab: publish a summary. */
export function publishHunterShare(msg: ShareMsg): void {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  tx ??= new BroadcastChannel(CHANNEL);
  tx.postMessage(msg);
}
