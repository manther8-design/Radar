// Site-wide identity used by metadata, the web manifest and share images.

function resolveSiteUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  // Vercel exposes the production domain at build time.
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL;
  if (vercel) return `https://${vercel}`;
  return "http://localhost:3000";
}

export const SITE = {
  name: "stockflow.",
  title: "stockflow. — US stocks order flow terminal",
  shortName: "stockflow",
  description:
    "Order flow terminal for US equities: live footprint charts, VWAP, CVD, order book, depth, volume z-score and time & sales. Fork of order-flow-screener tuned for stocks.",
  url: resolveSiteUrl(),
  repo: "https://github.com/zadescoxp/order-flow-screener",
  themeColor: "#08090b",
  accent: "#d7f75b",
  keywords: [
    "stock order flow",
    "US equities",
    "footprint chart",
    "volume profile",
    "cumulative delta",
    "CVD",
    "VWAP",
    "order book",
    "time and sales",
    "NVIDIA",
    "Tesla",
    "market microstructure",
    "Finnhub",
  ],
};
