/**
 * Provider-neutral contracts (spec §5). Analysis engines depend only on these
 * interfaces; each vendor implements an adapter that maps its payloads into
 * the internal models. Adding a provider never requires touching an engine.
 */
import type { EquityQuote } from "@/lib/providers/equities/contracts";
import type { TradePrint } from "@/lib/engine/equityTradeFlow";
import type { OptionChainRow, OptionQuote, OptionTrade } from "@/lib/options/types";

export type ProviderCapability =
  | "equity-trades" | "equity-quotes" | "options-trades" | "options-quotes" | "options-chain" | "historical";

export type ProviderCoverage = "consolidated" | "multi-venue" | "single-venue" | "unknown";

export type ProviderConnectionState = "idle" | "connecting" | "live" | "delayed" | "degraded" | "rate-limited" | "error" | "stopped" | "not-configured";

export interface ProviderStatus {
  id: string;
  label: string;
  state: ProviderConnectionState;
  capabilities: ProviderCapability[];
  coverage: ProviderCoverage;
  /** Venue name when the feed is a single exchange (never present it as SIP). */
  venue?: string;
  coverageNote?: string;
  lastEventAt: number | null;
  lastHeartbeatAt: number | null;
  latencyMs: number | null;
  subscriptions: number;
  errors: number;
  message?: string;
}

export interface ProviderHandlers {
  equityTrade?: (t: TradePrint) => void;
  equityQuote?: (q: EquityQuote) => void;
  optionTrade?: (t: OptionTrade) => void;
  optionQuote?: (q: OptionQuote) => void;
  optionChain?: (rows: OptionChainRow[], underlying: string) => void;
  status?: (s: ProviderStatus) => void;
}

export interface DataProvider {
  readonly id: string;
  readonly label: string;
  readonly capabilities: readonly ProviderCapability[];
  start(handlers: ProviderHandlers): Promise<void>;
  stop(): Promise<void>;
  subscribe(symbols: string[]): Promise<void>;
  unsubscribe(symbols: string[]): Promise<void>;
  reconnect(): Promise<void>;
  /** Called periodically; providers detect stale feeds here. */
  heartbeat(now: number): void;
  status(): ProviderStatus;
}

export type EquityTradeProvider = DataProvider & { capabilities: readonly ProviderCapability[] };
export type OptionsChainProvider = DataProvider;

export class ProviderError extends Error {
  constructor(message: string, readonly kind: "not-configured" | "unauthorized" | "rate-limited" | "upstream" | "invalid-input" | "timeout", readonly status = 500) {
    super(message);
  }
}
