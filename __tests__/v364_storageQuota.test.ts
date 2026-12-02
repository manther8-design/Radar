import { LocalStorageMemory, LOCAL_MEMORY_BUDGET_CHARS, type MemoryRecord } from "@/lib/options/contractMemory";
import { safeLocalStorage } from "@/lib/store/safeStorage";

function fakeStorage(quota: number) {
  const m = new Map<string, string>();
  const used = () => [...m.values()].reduce((a, v) => a + v.length, 0);
  return {
    get length() { return m.size; },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      const prev = m.get(k)?.length ?? 0;
      if (used() - prev + v.length > quota) { const e = new Error("quota"); e.name = "QuotaExceededError"; throw e; }
      m.set(k, v);
    },
    removeItem: (k: string) => { m.delete(k); },
    clear: () => m.clear(),
  };
}

const rec = (i: number, points: number): MemoryRecord => ({
  contractId: `C${i}`, firstDiscoveryAt: i,
  scoreHistory: Array.from({ length: points }, (_, t) => ({ t, price: 1, whale: 50, early: 50, acceleration: 50, explosion: 50, trap: 10, quality: 70, dataConfidence: 80, volumeRatio5m: 2, lifecycle: "WATCH", phase: "x" })),
} as unknown as MemoryRecord);

describe("v3.6.4 storage quota", () => {
  it("contract memory shrinks to fit its budget instead of failing", () => {
    Object.defineProperty(globalThis, "localStorage", { value: fakeStorage(5_000_000), configurable: true, writable: true });
    const mem = new LocalStorageMemory("sof.contractMemory.v1");
    mem.save(Array.from({ length: 600 }, (_, i) => rec(i, 240)));
    const raw = localStorage.getItem("sof.contractMemory.v1")!;
    expect(raw.length).toBeLessThanOrEqual(LOCAL_MEMORY_BUDGET_CHARS);
    expect(mem.load().length).toBeGreaterThan(0);
  });
  it("safe storage frees regenerable keys and never throws", () => {
    const fs = fakeStorage(1_000);
    Object.defineProperty(globalThis, "localStorage", { value: fs, configurable: true, writable: true });
    fs.setItem("sof.contractMemory.v1", "x".repeat(900));
    expect(() => safeLocalStorage.setItem("oft-alerts", "y".repeat(300))).not.toThrow();
    expect(fs.getItem("oft-alerts")).toBe("y".repeat(300));
    expect(fs.getItem("sof.contractMemory.v1")).toBeNull();
    expect(() => safeLocalStorage.setItem("oft-ui", "z".repeat(5_000))).not.toThrow();
  });
});
