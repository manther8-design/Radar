"use client";

import React from "react";
import { listStocksFeeds } from "@/lib/config/venues";
import { useSessionStore } from "@/lib/session/SessionContext";
import { Menu, MenuSection } from "@/components/ui/Primitives";
import { Icon } from "@/components/ui/Icons";

/** Explains which stock tape is live and how to upgrade from Demo. */
export default function DataFeedMenu() {
  const venue = useSessionStore((s) => s.venue);
  const feeds = listStocksFeeds();
  const active = feeds.find((f) => f.venue === venue);
  const liveReady = feeds.some((f) => f.quality === "live" && f.configured);

  return (
    <Menu
      hint="Data feed"
      buttonClassName={liveReady ? "has-alerts" : ""}
      label={
        <>
          <Icon.Layers />
          <span className="hide-compact">Feed</span>
        </>
      }
    >
      <div className="data-feed-menu">
        <MenuSection title="Active tape">
          <div className="menu-note" style={{ color: "var(--text-secondary)" }}>
            Now: <strong>{active?.label ?? String(venue)}</strong>
            {active?.quality === "demo" ? " · practice prints" : " · live trades"}
          </div>
        </MenuSection>
        <MenuSection title="Providers">
          {feeds.map((feed) => (
            <div key={feed.id} className="data-feed-row">
              <div>
                <strong>
                  {feed.label}
                  {feed.configured ? "" : " · not keyed"}
                </strong>
                <p>{feed.blurb}</p>
                <code>
                  {feed.id === "alpaca"
                    ? "ALPACA_API_KEY_ID + ALPACA_API_SECRET_KEY (server) · NEXT_PUBLIC_ALPACA_ENABLED=true"
                    : feed.id === "finnhub"
                    ? "NEXT_PUBLIC_FINNHUB_API_KEY"
                    : feed.id === "polygon"
                      ? "NEXT_PUBLIC_POLYGON_API_KEY"
                      : "built-in"}
                </code>
              </div>
              <a href={feed.docsUrl} target="_blank" rel="noopener noreferrer" className="ui-button">
                Docs
              </a>
            </div>
          ))}
        </MenuSection>
        <MenuSection title="Upgrade path">
          <div className="menu-note" style={{ color: "var(--text-secondary)" }}>
            1) Add a key to <code>.env.local</code> · 2) restart <code>npm run dev</code> · 3) pick
            Finnhub or Polygon in the venue menu. International tickers (e.g. BRBI11.SA) stay on Yahoo
            Demo.
          </div>
        </MenuSection>
      </div>
    </Menu>
  );
}
