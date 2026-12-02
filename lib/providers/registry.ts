/**
 * Data Provider Registry + shared utilities (rate limiting, subscription
 * management). Multiple providers can be registered; consumers ask for a
 * capability, not a vendor.
 */
import type { DataProvider, ProviderCapability, ProviderStatus } from "./types";

export class ProviderRegistry {
  private providers = new Map<string, DataProvider>();
  private preferred = new Map<ProviderCapability, string>();

  register(provider: DataProvider): void {
    if (this.providers.has(provider.id)) throw new Error(`Provider ${provider.id} already registered`);
    this.providers.set(provider.id, provider);
  }

  unregister(id: string): void {
    this.providers.delete(id);
    for (const [cap, pid] of this.preferred) if (pid === id) this.preferred.delete(cap);
  }

  prefer(capability: ProviderCapability, id: string): void {
    const p = this.providers.get(id);
    if (!p) throw new Error(`Unknown provider ${id}`);
    if (!p.capabilities.includes(capability)) throw new Error(`${id} does not provide ${capability}`);
    this.preferred.set(capability, id);
  }

  /** Preferred provider for a capability, else the first registered one that is not in error/not-configured. */
  for(capability: ProviderCapability): DataProvider | undefined {
    const pref = this.preferred.get(capability);
    if (pref) return this.providers.get(pref);
    const capable = [...this.providers.values()].filter((p) => p.capabilities.includes(capability));
    return capable.find((p) => !["error", "not-configured", "stopped"].includes(p.status().state)) ?? capable[0];
  }

  all(): DataProvider[] {
    return [...this.providers.values()];
  }

  statuses(): ProviderStatus[] {
    return this.all().map((p) => p.status());
  }

  heartbeat(now: number): void {
    for (const p of this.providers.values()) p.heartbeat(now);
  }
}

/** Token bucket: `capacity` requests, refilled at `perSecond`. */
export class RateLimiter {
  private tokens: number;
  private last: number;
  constructor(private readonly capacity: number, private readonly perSecond: number, now = Date.now()) {
    this.tokens = capacity;
    this.last = now;
  }
  private refill(now: number) {
    const dt = Math.max(0, now - this.last) / 1000;
    this.tokens = Math.min(this.capacity, this.tokens + dt * this.perSecond);
    this.last = now;
  }
  tryTake(now = Date.now(), n = 1): boolean {
    this.refill(now);
    if (this.tokens >= n) { this.tokens -= n; return true; }
    return false;
  }
  /** Milliseconds until `n` tokens are available. */
  waitMs(now = Date.now(), n = 1): number {
    this.refill(now);
    return this.tokens >= n ? 0 : Math.ceil(((n - this.tokens) / this.perSecond) * 1000);
  }
}

/** Reference-counted subscription set with a hard cap (prioritized by insertion of priority). */
export class SubscriptionManager {
  private refs = new Map<string, { count: number; priority: number }>();
  constructor(private readonly maxSubscriptions: number) {}

  add(symbol: string, priority = 0): { added: boolean; evicted?: string } {
    const key = symbol.toUpperCase();
    const cur = this.refs.get(key);
    if (cur) { cur.count++; cur.priority = Math.max(cur.priority, priority); return { added: false }; }
    let evicted: string | undefined;
    if (this.refs.size >= this.maxSubscriptions) {
      const lowest = [...this.refs.entries()].sort((a, b) => a[1].priority - b[1].priority)[0];
      if (!lowest || lowest[1].priority >= priority) throw new Error(`Subscription limit ${this.maxSubscriptions} reached`);
      this.refs.delete(lowest[0]);
      evicted = lowest[0];
    }
    this.refs.set(key, { count: 1, priority });
    return { added: true, evicted };
  }

  remove(symbol: string): boolean {
    const key = symbol.toUpperCase();
    const cur = this.refs.get(key);
    if (!cur) return false;
    cur.count--;
    if (cur.count <= 0) { this.refs.delete(key); return true; }
    return false;
  }

  list(): string[] {
    return [...this.refs.entries()].sort((a, b) => b[1].priority - a[1].priority).map(([k]) => k);
  }

  get size(): number { return this.refs.size; }
}

/** Exponential backoff with jitter for reconnects. */
export function backoffMs(attempt: number, baseMs = 1_000, maxMs = 60_000, random = Math.random): number {
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
  return Math.round(exp / 2 + (exp / 2) * random());
}
