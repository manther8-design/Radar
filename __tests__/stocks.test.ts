import { isStockMarketOpen } from "@/lib/adapters/stocks";
import { venueSupports, venuesForSelection } from "@/lib/adapters/capabilities";
import { isValidStockSymbol } from "@/lib/config/venues";

describe("US stocks market support", () => {
  it("is closed on weekends New York time", () => {
    // Saturday
    expect(isStockMarketOpen(new Date("2026-01-10T18:00:00.000Z"))).toBe(false);
  });

  it("routes stocks through Finnhub/Polygon/demo venues", () => {
    expect(venueSupports("demo-stocks", "NVDA", "stocks")).toBe(true);
    expect(venueSupports("finnhub-stocks", "TSLA", "stocks")).toBe(true);
    expect(venueSupports("polygon-stocks", "AAPL", "stocks")).toBe(true);
    expect(venueSupports("demo-stocks", "SOFI", "stocks")).toBe(true);
    expect(venueSupports("finnhub-stocks", "BRBI11.SA", "stocks")).toBe(false);
    expect(venueSupports("demo-stocks", "BRBI11.SA", "stocks")).toBe(true);
    expect(venueSupports("demo-stocks", "BTCUSDT", "stocks")).toBe(false);
    expect(venueSupports("binance-futures", "NVDA", "stocks")).toBe(false);
    expect(venuesForSelection("demo-stocks", "stocks", "AMZN")).toEqual(["demo-stocks"]);
  });

  it("validates ticker shapes", () => {
    expect(isValidStockSymbol("AAPL")).toBe(true);
    expect(isValidStockSymbol("BRK.B")).toBe(true);
    expect(isValidStockSymbol("BRBI11.SA")).toBe(true);
    expect(isValidStockSymbol("BTCUSDT")).toBe(false);
  });
});
