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
/** With continuous updates the debounce never settles; flush at least this often. */
const MAX_WAIT_MS = 10_000;
const firstPending = new Map<string, number>();
/** Browser-side write time of each key (to tell which copy — file or browser — is newer). */
const stampKey = (name: string) => `${name}::t`;
/**
 * v4.22 — CRITICAL: zustand writes the WHOLE state on every change, even before the saved state has
 * been loaded. With the file (async) storage there is a window after page load where the store is
 * still empty; any change in that window (a new board idea, an OI check…) was saved as "the" state
 * and replaced the saved trades in the browser AND in the file. Writes are now held back until the
 * first load of that key has finished in this tab.
 */
const loaded = new Set<string>();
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

function writeItem(name: string, value: string): void {
  safeLocalStorage.setItem(name, value);
  safeLocalStorage.setItem(stampKey(name), String(Date.now()));
  if (typeof window === "undefined") return;
  hookUnload();
  latest.set(name, value);
  const now = Date.now();
  if (!firstPending.has(name)) firstPending.set(name, now);
  if (timers.has(name)) clearTimeout(timers.get(name)!);
  const waited = now - (firstPending.get(name) ?? now);
  const delay = waited >= MAX_WAIT_MS ? 0 : Math.min(DEBOUNCE_MS, MAX_WAIT_MS - waited);
  timers.set(name, setTimeout(() => { timers.delete(name); firstPending.delete(name); void push(name); }, delay));
}

async function loadItem(name: string): Promise<string | null> {
  const local = safeLocalStorage.getItem(name) as string | null;
  const localAt = Number(safeLocalStorage.getItem(stampKey(name))) || 0;
  let status = 0;
  try {
    const r = await fetch(`/api/storage/${encodeURIComponent(name)}`, { cache: "no-store" });
    status = r.status;
    if (r.ok) {
      const text = await r.text();
      const fileAt = Number(r.headers.get("X-Updated-At")) || 0;
      // v4.20: another tab may have changed the browser copy while its file write was still
      // waiting (debounce). The newer copy wins; a newer browser copy is re-sent to the file.
      if (local && local !== text && localAt > fileAt + 1_000) {
        latest.set(name, local); void push(name);
        return local;
      }
      safeLocalStorage.setItem(name, text); // keep the fast copy in step
      if (fileAt) safeLocalStorage.setItem(stampKey(name), String(fileAt));
      return text;
    }
  } catch { /* server unreachable: fall back to the browser copy */ }
  // Only when the file truly does not exist yet (404): seed it from the browser copy.
  // Any other failure (rate limit, server error) must not overwrite a good file with an old copy.
  if (local && status === 404) { latest.set(name, local); void push(name); }
  return local;
}

export const fileBackedStorage: StateStorage = {
  getItem: async (name) => {
    if (typeof window === "undefined") return null;
    try { return await loadItem(name); } finally { loaded.add(name); }
  },
  setItem: (name, value) => {
    // Not loaded yet in this tab: the in-memory state is still empty — never let it replace saved data.
    if (typeof window !== "undefined" && !loaded.has(name)) return;
    writeItem(name, value);
  },
  removeItem: (name) => {
    safeLocalStorage.removeItem(name);
  },
};

/** Test hook. */
export function _markLoadedForTests(name: string): void { loaded.add(name); }
