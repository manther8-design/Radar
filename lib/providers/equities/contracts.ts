import type { TradePrint } from "@/lib/engine/equityTradeFlow";

export type EquityFeedCapability = "trades" | "quotes" | "l1" | "l2" | "l3" | "historical";
export type EquityFeedCoverage = "single-venue" | "multi-venue" | "consolidated";
export interface EquityQuote {
  symbol:string; timestamp:number; bid:number; bidSize:number; ask:number; askSize:number;
  venue?:string; source:string;
}
export interface EquityDepthLevel { price:number; size:number; orderCount?:number }
export interface EquityDepth {
  symbol:string; timestamp:number; venue:string;
  bids:EquityDepthLevel[]; asks:EquityDepthLevel[];
}
export interface EquityProviderStatus {
  provider:string; connected:boolean; live:boolean; capabilities:EquityFeedCapability[];
  coverage:EquityFeedCoverage; message?:string; lastEventAt?:number;
}
export interface EquityDataProvider {
  readonly id:string;
  readonly capabilities:readonly EquityFeedCapability[];
  readonly coverage:EquityFeedCoverage;
  connect(symbols:string[], handlers:{
    trade:(trade:TradePrint)=>void;
    quote?:(quote:EquityQuote)=>void;
    depth?:(depth:EquityDepth)=>void;
    status?:(status:EquityProviderStatus)=>void;
  }):Promise<()=>void>;
}

/** Static capabilities are intentionally separate from credentials and entitlements. */
export const EQUITY_PROVIDER_CATALOG = [
  {id:"finnhub",label:"Finnhub",capabilities:["trades"],coverage:"multi-venue",mode:"live",note:"Trade prints; aggressor side may need inference."},
  {id:"massive",label:"Massive / Polygon",capabilities:["trades","quotes"],coverage:"single-venue",mode:"plan-dependent",note:"Feed coverage depends on IEX/SIP entitlement."},
  {id:"databento",label:"Databento",capabilities:["trades","quotes","l1","l2","l3","historical"],coverage:"single-venue",mode:"plan-dependent",note:"Direct-venue datasets; not a consolidated SIP feed per vendor response."},
  {id:"demo",label:"Demo",capabilities:["historical"],coverage:"single-venue",mode:"simulation",note:"Synthetic data; never use for live trading decisions."},
] as const;

export function providerCanSupport(provider:EquityDataProvider, required:EquityFeedCapability[]):boolean {
  return required.every(capability=>provider.capabilities.includes(capability));
}
