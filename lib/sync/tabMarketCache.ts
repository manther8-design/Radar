// ============================================================
// TAB MARKET CACHE — IndexedDB snapshot + BroadcastChannel sync
// New tabs hydrate candles/volumes instantly; peers stay live.
// ============================================================

import type {
  FootprintCandle,
  FootprintLevel,
  FlowBar,
  MarketTicker,
  SessionStats,
  VolumeProfile,
  Timeframe,
  MarketType,
} from "@/lib/types/market";

const DB_NAME = "oft-tab-market-v1";
const STORE = "snapshots";
const CHANNEL = "oft-market-live";

export interface MarketSnapshot {
  key: string;
  symbol: string;
  marketType: MarketType;
  timeframe: Timeframe;
  savedAt: number;
  candles: SerializedCandle[];
  currentCandle: SerializedCandle | null;
  flowBars: FlowBar[];
  session: SessionStats | null;
  ticker: MarketTicker | null;
  volumeProfile: VolumeProfile | null;
}

export type SerializedCandle = Omit<FootprintCandle, "levels"> & {
  levels: [number, FootprintLevel][];
};

export function marketCacheKey(symbol: string, marketType: string, timeframe: string): string {
  // v2: older snapshots could hold another symbol's candles (switch race) — discard them.
  return `V2:${marketType}:${symbol}:${timeframe}`.toUpperCase();
}

export function serializeCandle(c: FootprintCandle): SerializedCandle {
  return {
    ...c,
    levels: c.levels instanceof Map ? [...c.levels.entries()] : [],
  };
}

export function deserializeCandle(c: SerializedCandle): FootprintCandle {
  return {
    ...c,
    levels: new Map(c.levels ?? []),
  };
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("no indexedDB"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("idb open failed"));
  });
}

export async function saveMarketSnapshot(snap: MarketSnapshot): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(snap);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore quota / private mode
  }
}

export async function loadMarketSnapshot(key: string): Promise<MarketSnapshot | null> {
  try {
    const db = await openDb();
    const snap = await new Promise<MarketSnapshot | null>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve((req.result as MarketSnapshot) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return snap;
  } catch {
    return null;
  }
}

type LiveMsg =
  | { type: "snapshot"; snap: MarketSnapshot }
  | { type: "request"; key: string; from: string }
  | { type: "ping"; key: string; tabId: string; ts: number };

let channel: BroadcastChannel | null = null;
const tabId =
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `tab-${Math.random().toString(36).slice(2)}`;

function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  if (!channel) channel = new BroadcastChannel(CHANNEL);
  return channel;
}

export function broadcastSnapshot(snap: MarketSnapshot): void {
  try {
    getChannel()?.postMessage({ type: "snapshot", snap } satisfies LiveMsg);
  } catch {
    // structured clone may fail — ignore
  }
}

export function requestSnapshot(key: string): void {
  try {
    getChannel()?.postMessage({ type: "request", key, from: tabId } satisfies LiveMsg);
  } catch {
    // ignore
  }
}

export function subscribeTabSync(handlers: {
  onSnapshot: (snap: MarketSnapshot) => void;
  onRequest?: (key: string, from: string) => void;
}): () => void {
  const ch = getChannel();
  if (!ch) return () => {};
  const onMsg = (ev: MessageEvent<LiveMsg>) => {
    const data = ev.data;
    if (!data || typeof data !== "object") return;
    if (data.type === "snapshot") handlers.onSnapshot(data.snap);
    if (data.type === "request") handlers.onRequest?.(data.key, data.from);
  };
  ch.addEventListener("message", onMsg);
  return () => ch.removeEventListener("message", onMsg);
}

export { tabId };
