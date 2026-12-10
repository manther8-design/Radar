"use client";
/**
 * Hybrid persistence for zustand (v4.18): the browser copy (localStorage) stays for speed and
 * cross-tab sync, and every change is also written to a JSON file on this computer through
 * /api/storage/<key> (debounced). On load the file wins when it exists, so clearing the
 * browser, switching browsers or reinstalling no longer loses paper trades and learning.
 */
import type { StateStorage } from "zustand/middleware";
import { safeLocalStorage } from "@/lib/store/safeStorage";

const DEBOUNCE_MS = 2_000;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const latest = new Map<string, string>();
/** Last file write result per key, for the UI. */
export const fileSaveStatus = new Map<string, { at: number; ok: boolean; error?: string }>();

async function push(name: string) {
  const body = latest.get(name);
  if (body === undefined) return;
  try {
    const r = await fetch(`/api/storage/${encodeURIComponent(name)}`, { method: "PUT", body, headers: { "Content-Type": "application/json" } });
    fileSaveStatus.set(name, { at: Date.now(), ok: r.ok, error: r.ok ? undefined : `HTTP ${r.status}` });
  } catch (e) {
    fileSaveStatus.set(name, { at: Date.now(), ok: false, error: e instanceof Error ? e.message : "network" });
  }
}

let unloadHooked = false;
function hookUnload() {
  if (unloadHooked || typeof window === "undefined") return;
  unloadHooked = true;
  window.addEventListener("pagehide", () => {
    for (const [name, t] of timers) {
      clearTimeout(t);
      const body = latest.get(name);
      if (body !== undefined && navigator.sendBeacon) navigator.sendBeacon(`/api/storage/${encodeURIComponent(name)}`, new Blob([body], { type: "application/json" }));
    }
    timers.clear();
  });
}

export const fileBackedStorage: StateStorage = {
  getItem: async (name) => {
    if (typeof window === "undefined") return null;
    try {
      const r = await fetch(`/api/storage/${encodeURIComponent(name)}`, { cache: "no-store" });
      if (r.ok) {
        const text = await r.text();
        safeLocalStorage.setItem(name, text); // keep the fast copy in step
        return text;
      }
    } catch { /* server unreachable: fall back to the browser copy */ }
    const local = safeLocalStorage.getItem(name) as string | null;
    // First run after the update: seed the file from the browser copy.
    if (local) { latest.set(name, local); void push(name); }
    return local;
  },
  setItem: (name, value) => {
    safeLocalStorage.setItem(name, value);
    if (typeof window === "undefined") return;
    hookUnload();
    latest.set(name, value);
    if (timers.has(name)) clearTimeout(timers.get(name)!);
    timers.set(name, setTimeout(() => { timers.delete(name); void push(name); }, DEBOUNCE_MS));
  },
  removeItem: (name) => {
    safeLocalStorage.removeItem(name);
  },
};
