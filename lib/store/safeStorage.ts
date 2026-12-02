/**
 * localStorage wrapper for zustand persist: never throws. On a quota error it
 * frees space from large, regenerable keys (options contract memory, signal
 * logs) and retries once; if still full the write is skipped silently.
 */
import type { StateStorage } from "zustand/middleware";

/** Regenerable keys, largest-value first is decided at runtime. */
const EVICTABLE_PREFIXES = ["sof.contractMemory", "institutional-radar-", "oft-signal-outcomes"];

export function freeLocalStorageSpace(exceptKey?: string): number {
  const ls = typeof localStorage !== "undefined" ? localStorage : null;
  if (!ls) return 0;
  const candidates: Array<{ key: string; size: number }> = [];
  for (let i = 0; i < ls.length; i++) {
    const key = ls.key(i);
    if (!key || key === exceptKey) continue;
    if (!EVICTABLE_PREFIXES.some((p) => key.startsWith(p))) continue;
    candidates.push({ key, size: (ls.getItem(key) ?? "").length });
  }
  candidates.sort((a, b) => b.size - a.size);
  let freed = 0;
  for (const c of candidates) {
    if (c.size < 50_000 && freed > 0) break;
    try { ls.removeItem(c.key); freed += c.size; } catch { /* ignore */ }
  }
  return freed;
}

export const safeLocalStorage: StateStorage = {
  getItem: (name) => {
    try { return typeof localStorage !== "undefined" ? localStorage.getItem(name) : null; } catch { return null; }
  },
  setItem: (name, value) => {
    if (typeof localStorage === "undefined") return;
    try { localStorage.setItem(name, value); return; } catch { /* quota */ }
    try { if (freeLocalStorageSpace(name) > 0) localStorage.setItem(name, value); } catch { /* still full — skip */ }
  },
  removeItem: (name) => {
    try { if (typeof localStorage !== "undefined") localStorage.removeItem(name); } catch { /* ignore */ }
  },
};
