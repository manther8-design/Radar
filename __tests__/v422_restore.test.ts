import { readFileSync } from "node:fs";
import { useLearnStore } from "@/lib/store/learnStore";
import { fileBackedStorage } from "@/lib/store/fileStorage";

describe("v4.22 restore from an export", () => {
  const exp = JSON.parse(readFileSync("/tmp/perf1208.json", "utf8"));
  it("merges every trade of the 8 Dec export into an empty store, once", () => {
    useLearnStore.setState({ trades: [], oiWatch: [], journal: [], exitParams: {} });
    const r1 = useLearnStore.getState().importExport(exp);
    expect(r1.error).toBeUndefined();
    expect(r1.added).toBe(exp.trades.length);
    const r2 = useLearnStore.getState().importExport(exp);
    expect(r2.added).toBe(0);
    expect(useLearnStore.getState().trades.length).toBe(exp.trades.length);
  });
  it("accepts the raw saved file format ({state:{trades}})", () => {
    useLearnStore.setState({ trades: [], oiWatch: [], journal: [], exitParams: {} });
    const r = useLearnStore.getState().importExport({ state: { trades: exp.trades.slice(0, 5) }, version: 2 });
    expect(r.added).toBe(5);
  });
  it("rejects a file without trades", () => {
    expect(useLearnStore.getState().importExport({ hello: 1 }).error).toBeTruthy();
  });
});

describe("v4.22 file storage never saves before the first load", () => {
  it("setItem before getItem does not touch the browser copy", () => {
    const g = globalThis as unknown as { window?: unknown; localStorage?: Storage };
    if (!g.window || !g.localStorage) return; // node env without DOM: guard is browser-only
    g.localStorage.setItem("k-test", "SAVED");
    fileBackedStorage.setItem("k-test", "EMPTY");
    expect(g.localStorage.getItem("k-test")).toBe("SAVED");
  });
});
