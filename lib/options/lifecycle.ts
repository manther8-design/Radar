/**
 * State machines with explicit transition tables. A machine only moves along
 * an allowed edge; when the desired state is several edges away it advances
 * one edge per evaluation (shortest path), recording every transition time.
 */
export type ActivityPhase = "DORMANT" | "AWAKENING" | "ACTIVE" | "ACCELERATING" | "EXPLOSION" | "COOLING" | "EXHAUSTION";

export const ACTIVITY_TRANSITIONS: Record<ActivityPhase, ActivityPhase[]> = {
  DORMANT: ["AWAKENING", "ACTIVE"],
  AWAKENING: ["ACTIVE", "ACCELERATING", "DORMANT"],
  ACTIVE: ["ACCELERATING", "COOLING", "DORMANT"],
  ACCELERATING: ["EXPLOSION", "COOLING", "ACTIVE"],
  EXPLOSION: ["COOLING", "EXHAUSTION"],
  COOLING: ["ACTIVE", "ACCELERATING", "EXHAUSTION", "DORMANT"],
  EXHAUSTION: ["DORMANT", "COOLING"],
};

export type HunterState =
  | "DISCOVERED" | "WATCHING" | "AWAKENING" | "EARLY WHALE" | "ACCELERATING" | "CONFIRMED"
  | "EXPLOSION" | "EXTENDED" | "COOLING" | "EXHAUSTION" | "INVALIDATED" | "ARCHIVED";

export const HUNTER_TRANSITIONS: Record<HunterState, HunterState[]> = {
  DISCOVERED: ["WATCHING", "INVALIDATED", "ARCHIVED"],
  WATCHING: ["AWAKENING", "EARLY WHALE", "INVALIDATED", "ARCHIVED"],
  AWAKENING: ["EARLY WHALE", "ACCELERATING", "WATCHING", "INVALIDATED"],
  "EARLY WHALE": ["ACCELERATING", "CONFIRMED", "COOLING", "INVALIDATED"],
  ACCELERATING: ["CONFIRMED", "EXPLOSION", "COOLING", "INVALIDATED"],
  CONFIRMED: ["EXPLOSION", "COOLING", "INVALIDATED"],
  EXPLOSION: ["EXTENDED", "COOLING", "EXHAUSTION"],
  EXTENDED: ["COOLING", "EXHAUSTION"],
  COOLING: ["ACCELERATING", "EXHAUSTION", "INVALIDATED", "ARCHIVED"],
  EXHAUSTION: ["INVALIDATED", "ARCHIVED"],
  INVALIDATED: ["ARCHIVED"],
  ARCHIVED: [],
};

export interface Transition<S extends string> { from: S; to: S; at: number; reason: string }

export class StateMachine<S extends string> {
  private current: S;
  private enteredAt: number;
  readonly history: Transition<S>[] = [];

  constructor(private readonly table: Record<S, S[]>, initial: S, now: number) {
    this.current = initial;
    this.enteredAt = now;
  }

  get state(): S { return this.current; }
  get since(): number { return this.enteredAt; }

  canTransition(to: S): boolean {
    return this.table[this.current].includes(to);
  }

  /** Direct transition; throws on a disallowed edge. */
  transition(to: S, now: number, reason: string): void {
    if (to === this.current) return;
    if (!this.canTransition(to)) throw new Error(`Illegal transition ${this.current} → ${to}`);
    this.history.push({ from: this.current, to, at: now, reason });
    if (this.history.length > 200) this.history.shift();
    this.current = to;
    this.enteredAt = now;
  }

  /** Next hop on the shortest allowed path to `target`, or null if unreachable. */
  nextHop(target: S): S | null {
    if (target === this.current) return null;
    const prev = new Map<S, S>();
    const queue: S[] = [this.current];
    const seen = new Set<S>([this.current]);
    while (queue.length) {
      const s = queue.shift()!;
      for (const n of this.table[s]) {
        if (seen.has(n)) continue;
        seen.add(n);
        prev.set(n, s);
        if (n === target) {
          let hop: S = n;
          while (prev.get(hop) !== this.current) hop = prev.get(hop)!;
          return hop;
        }
        queue.push(n);
      }
    }
    return null;
  }

  /** Advance one allowed edge toward `target`. Returns the transition made, if any. */
  stepToward(target: S, now: number, reason: string, minDwellMs = 0): Transition<S> | null {
    if (target === this.current) return null;
    if (now - this.enteredAt < minDwellMs) return null;
    const hop = this.nextHop(target);
    if (!hop) return null;
    this.transition(hop, now, reason);
    return this.history[this.history.length - 1];
  }

  timeIn(state: S): number | null {
    const t = this.history.find((h) => h.to === state);
    return t ? t.at : null;
  }

  visited(state: S): boolean {
    return this.current === state || this.history.some((h) => h.to === state || h.from === state);
  }
}
