import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  // Dev "N" issues badge: move it off the bottom-left (table symbol column).
  devIndicators: { position: "top-right" },
  // Keep ws (and its optional native helpers) out of the webpack server bundle.
  serverExternalPackages: ["ws", "bufferutil", "utf-8-validate"],
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
