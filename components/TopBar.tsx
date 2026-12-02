"use client";

import Link from "next/link";
import { useSessionStore } from "@/lib/session/SessionContext";
import type { PanelVisibility, Timeframe, ToolProfile, Venue, VenueSelection } from "@/lib/types/market";
import {
  FOREX_SYMBOLS,
  STOCK_SYMBOLS,
  isValidStockSymbol,
  normalizeStockSymbol,
  preferredStocksVenue,
} from "@/lib/config/venues";
import { useCustomStocks } from "@/lib/store/customStocks";
import { THEME_OPTIONS, type Theme } from "@/lib/theme";
import { stocksVenuesForPicker, venueSupports } from "@/lib/adapters/capabilities";
import DataFeedMenu from "@/components/DataFeedMenu";
import { CRYPTO_ASSETS, CRYPTO_SYMBOLS } from "@/lib/config/instruments";
import { AssetLogo, VenueLogo } from "@/components/AssetLogo";
import { Picker, type PickerOption } from "@/components/ui/Picker";
import { useUIStore } from "@/lib/store/uiStore";
import { GitHubIcon, REPO_URL, Wordmark } from "@/components/Logo";
import { Icon } from "@/components/ui/Icons";
import { Menu, MenuCheckbox, MenuSection, Segmented, Select } from "@/components/ui/Primitives";
import AlertsMenu from "@/components/AlertsMenu";
import RecordingsMenu from "@/components/RecordingsMenu";
import ExportMenu from "@/components/ExportMenu";

const TIMEFRAMES: { value: Timeframe; label: string }[] = [
  { value: "1m", label: "1m" }, { value: "5m", label: "5m" }, { value: "15m", label: "15m" },
  { value: "30m", label: "30m" }, { value: "1h", label: "1H" }, { value: "4h", label: "4H" },
  { value: "1d", label: "1D" },
];
const PROFILES: { value: ToolProfile; label: string; title: string }[] = [
  { value: "watch", label: "Watch 20", title: "Twenty stocks — situation + all engine states" },
  { value: "waves", label: "Waves", title: "Fullscreen Pre-Wave · Crash Catch · Force Flow · Vision" },
  { value: "order-flow", label: "Order Flow", title: "Footprint, tape, CVD and volume z-score" },
  { value: "liquidity", label: "Liquidity", title: "Order book, depth, imbalance and traded-volume heatmap" },
  { value: "volatility", label: "Volatility", title: "Realized volatility, volume z-score and tape" },
];
const VENUES: Record<"perpetual" | "spot", { value: Venue; label: string }[]> = {
  perpetual: [
    { value: "binance-futures", label: "Binance" }, { value: "bybit-futures", label: "Bybit" },
    { value: "okx-futures", label: "OKX" }, { value: "hyperliquid", label: "Hyperliquid" },
    { value: "bitget-futures", label: "Bitget" }, { value: "deribit", label: "Deribit" },
  ],
  spot: [
    { value: "binance-spot", label: "Binance" }, { value: "coinbase-spot", label: "Coinbase" },
    { value: "okx-spot", label: "OKX" }, { value: "bybit-spot", label: "Bybit" }, { value: "bitget-spot", label: "Bitget" },
  ],
};
const PANEL_ITEMS: { key: keyof PanelVisibility; label: string; hint: string; group: "Chart" | "Studies" | "Sidebar" }[] = [
  { key: "volumeProfile", label: "Session profile", hint: "Volume by price beside the footprint", group: "Chart" },
  { key: "heatmap", label: "Traded-volume heatmap", hint: "Executed volume by price", group: "Chart" },
  { key: "preWave", label: "Pre-Wave Sniper", hint: "Detect the wave before it starts", group: "Studies" },
  { key: "crashCatch", label: "Crash Catch", hint: "Vertical dump or rocket before the cliff", group: "Studies" },
  { key: "smartMoney", label: "Smart Money", hint: "Trend → liquidity pool → sweep → RSI div → MSS entry", group: "Studies" },
  { key: "pivotLevels", label: "Pivot S/R", hint: "PP=(H+L+C)/3 · R/S with k=0.386, 0.5, 0.618", group: "Studies" },
  { key: "forceFlow", label: "Force Flow", hint: "Liquidation cascade + OI divergence (perps)", group: "Studies" },
  { key: "waveVision", label: "Wave Vision", hint: "Bias, pulse, BOS / EMA / RSI wave marks", group: "Studies" },
  { key: "cvd", label: "Cumulative delta", hint: "CVD with price overlay", group: "Studies" },
  { key: "volumeZ", label: "Volume z-score", hint: "Unusual participation", group: "Studies" },
  { key: "openInterest", label: "Open interest", hint: "OI with price and regime (perps)", group: "Studies" },
  { key: "liquidations", label: "Liquidations", hint: "Forced longs / shorts per bucket (perps)", group: "Studies" },
  { key: "venues", label: "Venues", hint: "Price, flow and lead / lag by venue", group: "Studies" },
  { key: "volatility", label: "Realized volatility", hint: "RV, ATR, Parkinson", group: "Studies" },
  { key: "depthOfMarket", label: "Market depth", hint: "Cumulative liquidity curve", group: "Studies" },
  { key: "orderBook", label: "Order book", hint: "Price ladder", group: "Sidebar" },
  { key: "obi", label: "Book imbalance", hint: "OBI gauge and history", group: "Sidebar" },
  { key: "timeSales", label: "Time & sales", hint: "Executed prints", group: "Sidebar" },
];

export default function TopBar() {
  const symbol = useSessionStore((s) => s.symbol);
  const venue = useSessionStore((s) => s.venue);
  const marketType = useSessionStore((s) => s.marketType);
  const timeframe = useSessionStore((s) => s.timeframe);
  const setSymbol = useSessionStore((s) => s.setSymbol);
  const setVenue = useSessionStore((s) => s.setVenue);
  const setSelectedVenues = useSessionStore((s) => s.setSelectedVenues);
  const setMarketType = useSessionStore((s) => s.setMarketType);
  const setTimeframe = useSessionStore((s) => s.setTimeframe);
  const theme = useUIStore((s) => s.theme);
  const setTheme = useUIStore((s) => s.setTheme);
  const panels = useUIStore((s) => s.panels);
  const toolProfile = useUIStore((s) => s.toolProfile);
  const setToolProfile = useUIStore((s) => s.setToolProfile);
  const setPanelVisible = useUIStore((s) => s.setPanelVisible);
  // During a replay the market is fixed by the recording.
  const replaying = useSessionStore((s) => s.replay !== null);

  const isForex = marketType === "forex";
  const isStocks = marketType === "stocks";
  const customStocks = useCustomStocks((s) => s.symbols);
  const addCustomStock = useCustomStocks((s) => s.add);
  const STOCK_NAMES: Record<string, string> = {
    NVDA: "NVIDIA",
    TSLA: "Tesla",
    AMZN: "Amazon",
    AAPL: "Apple",
    MSFT: "Microsoft",
    META: "Meta",
    GOOGL: "Alphabet",
    AMD: "AMD",
    AVGO: "Broadcom",
    NFLX: "Netflix",
    COIN: "Coinbase",
    PLTR: "Palantir",
    INTC: "Intel",
    BABA: "Alibaba",
    SPY: "S&P 500 ETF",
    QQQ: "Nasdaq 100 ETF",
    IWM: "Russell 2000 ETF",
    DIA: "Dow ETF",
    ORCL: "Oracle",
    CRM: "Salesforce",
    UBER: "Uber",
    SHOP: "Shopify",
    DIS: "Disney",
    BA: "Boeing",
    JPM: "JPMorgan",
    GS: "Goldman Sachs",
    XOM: "Exxon",
    CVX: "Chevron",
    COST: "Costco",
    WMT: "Walmart",
    NKE: "Nike",
    SNOW: "Snowflake",
    ARM: "Arm",
    SMCI: "Super Micro",
    MSTR: "MicroStrategy",
    RIOT: "Riot",
    MARA: "Marathon",
    "BRBI11.SA": "BR Partners (B3)",
    BRBI: "BR Partners (US ADR)",
  };
  const stockList = Array.from(new Set([...customStocks, ...STOCK_SYMBOLS]));
  const instrumentOptions: PickerOption<string>[] = isForex
    ? FOREX_SYMBOLS.map((pair) => ({ value: pair, label: pair, sub: "Spot FX", icon: <AssetLogo symbol={pair} size={22} /> }))
    : isStocks
      ? stockList.map((sym) => ({
          value: sym,
          label: sym,
          sub: STOCK_NAMES[sym] ?? (customStocks.includes(sym) ? "Custom" : "US equity"),
          keywords: sym,
          icon: <AssetLogo symbol={sym} size={22} />,
        }))
      : CRYPTO_ASSETS.map((asset) => {
          const value = `${asset.base}USDT`;
          return {
            value,
            label: value,
            sub: asset.name,
            keywords: asset.base,
            icon: <AssetLogo symbol={value} size={22} />,
          };
        });
  const venueOptions = marketType === "perpetual" || marketType === "spot" ? VENUES[marketType] : [];
  const stockVenues = stocksVenuesForPicker();
  const aggregateValue: VenueSelection = marketType === "perpetual" ? "all-perps" : "all-spot";
  const hideVenuePicker = isForex;

  const aggregateFor = (sym: string) =>
    venueOptions.filter((v) => venueSupports(v.value, sym, marketType)).map((v) => v.value);

  const chooseSymbol = (next: string) => {
    if (isStocks) {
      const nextSymbol = normalizeStockSymbol(next);
      if (!isValidStockSymbol(nextSymbol)) return;
      addCustomStock(nextSymbol);
      setSymbol(nextSymbol);
      const preferred = preferredStocksVenue(nextSymbol);
      if (!venueSupports(venue as Venue, nextSymbol, "stocks")) setVenue(preferred);
      else if (nextSymbol.includes(".") && venue !== "demo-stocks") setVenue("demo-stocks");
      return;
    }
    setSymbol(next);
    if (isForex) return;
    if (venue === aggregateValue) setSelectedVenues(aggregateFor(next));
    else if (!venueSupports(venue as Venue, next, marketType)) {
      // The current exchange doesn't list this coin: fall back to the first one that does.
      const fallback = venueOptions.find((v) => venueSupports(v.value, next, marketType));
      if (fallback) setVenue(fallback.value);
    }
  };

  const venuePickerOptions: PickerOption<VenueSelection>[] = isStocks
    ? stockVenues.map((v) => ({
        value: v.value,
        label: v.label,
        sub: !v.ready
          ? v.value === "alpaca-stocks"
            ? "Add ALPACA keys + NEXT_PUBLIC_ALPACA_ENABLED=true"
            : "Add API key in .env.local"
          : venueSupports(v.value, symbol, "stocks")
            ? v.value === "demo-stocks"
              ? "Yahoo synthetic tape"
              : v.value === "alpaca-stocks"
                ? "Trades + quotes · server relay"
                : "Live US trades"
            : `No ${symbol} on this feed`,
        disabled: !v.ready || !venueSupports(v.value, symbol, "stocks"),
        icon: <VenueLogo venue={v.value} size={20} />,
      }))
    : [
        {
          value: aggregateValue,
          label: marketType === "perpetual" ? "All perps" : "All spot",
          sub: `Aggregated · ${aggregateFor(symbol).length} venues`,
          icon: <VenueLogo venue={aggregateValue} size={20} />,
        },
        ...venueOptions.map((v) => ({
          value: v.value as VenueSelection,
          label: v.label,
          sub: venueSupports(v.value, symbol, marketType)
            ? marketType === "perpetual"
              ? "Perpetual"
              : "Spot"
            : `No ${symbol} market`,
          disabled: !venueSupports(v.value, symbol, marketType),
          icon: <VenueLogo venue={v.value} size={20} />,
        })),
      ];

  const chooseVenue = (next: VenueSelection) => {
    setVenue(next);
    if (!isStocks && next === aggregateValue) {
      setSelectedVenues(aggregateFor(symbol));
    }
  };

  return (
    <header className="topbar">
      <Link className="brand" href="/" aria-label="orderflow home">
        <Wordmark size={28} />
      </Link>

      <fieldset className="topbar-market" disabled={replaying} title={replaying ? "Exit the replay to change the market" : undefined}>
      <div className="topbar-group">
        <Segmented
          value={marketType}
          onChange={(next) => {
            if (next === marketType) return;
            setMarketType(next);
            if (next === "forex") setSymbol("EUR/USD");
            else if (next === "stocks") setSymbol("NVDA");
            else if (isForex || isStocks || !CRYPTO_SYMBOLS.includes(symbol)) setSymbol("BTCUSDT");
          }}
          options={[
            { value: "stocks", label: "Stocks", title: "US equities order flow" },
            { value: "perpetual", label: "Perp", title: "Crypto perpetual futures" },
            { value: "spot", label: "Spot", title: "Crypto spot" },
            { value: "forex", label: "FX", title: "Foreign exchange" },
          ]}
          ariaLabel="Market"
        />
      </div>

      <div className="topbar-group">
        <Picker
          searchable
          className="instrument-picker"
          value={symbol}
          options={instrumentOptions}
          onChange={chooseSymbol}
          ariaLabel="Instrument"
          width={300}
          allowCustom={isStocks}
          validateCustom={isValidStockSymbol}
          customLabel={() => "Add ticker · Enter"}
        />
        {!hideVenuePicker && (
          <Picker
            value={venue}
            options={venuePickerOptions}
            onChange={chooseVenue}
            ariaLabel="Venue"
            width={260}
          />
        )}
      </div>

      <div className="topbar-group">
        <Segmented accent value={timeframe} onChange={setTimeframe} options={TIMEFRAMES} ariaLabel="Candle interval" />
      </div>
      </fieldset>

      <div className="topbar-spacer" />

      <div className="topbar-group topbar-tools">
        {isStocks && <DataFeedMenu />}
        <AlertsMenu />
        <RecordingsMenu />
        <ExportMenu />
      </div>

      <div className="topbar-group">
        <Segmented value={toolProfile} onChange={setToolProfile} options={PROFILES} ariaLabel="Workspace" />
        <Menu hint="Panels" label={<><Icon.Layout /><span className="hide-compact">Panels</span></>}>
          {(["Chart", "Studies", "Sidebar"] as const).map((group) => (
            <MenuSection key={group} title={group}>
              {PANEL_ITEMS.filter((item) => item.group === group).map((item) => (
                <MenuCheckbox
                  key={item.key}
                  checked={panels[item.key]}
                  onChange={(checked) => setPanelVisible(item.key, checked)}
                  label={item.label}
                  hint={item.hint}
                />
              ))}
            </MenuSection>
          ))}
        </Menu>
        <Select className="theme-select" value={theme} onChange={(e) => setTheme(e.target.value as Theme)} aria-label="Theme">
          {THEME_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </Select>
      </div>

      <a
        className="ui-button contribute-button is-primary"
        href={REPO_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Contribute on GitHub"
        data-hint="Contribute on GitHub"
      >
        <GitHubIcon size={15} />
        <span className="contribute-label">Contribute</span>
      </a>
      <span className="topbar-break" aria-hidden />
    </header>
  );
}
