/** SERVER-ONLY: which options provider serves the API routes. */
import { alpacaConfig } from "@/lib/providers/alpaca/server";
import { massiveConfig } from "./massiveServer";
import { thetaConfig } from "@/lib/providers/thetadata/server";

export type OptionsProviderId = "alpaca" | "massive" | "thetadata";

export function activeOptionsProvider(): OptionsProviderId | null {
  const pref = process.env.OPTIONS_PROVIDER;
  const alpaca = alpacaConfig().configured, massive = massiveConfig().configured, theta = thetaConfig().configured;
  if (pref === "thetadata" && theta) return "thetadata";
  if (pref === "alpaca" && alpaca) return "alpaca";
  if (pref === "massive" && massive) return "massive";
  // Real-time ThetaData beats Alpaca's free indicative feed when both are set.
  if (theta && !(alpaca && alpacaConfig().optionsFeed === "opra")) return "thetadata";
  if (alpaca) return "alpaca";
  if (massive) return "massive";
  return null;
}

/** Free / indicative feeds are flagged as TEST so their signals never mix with real statistics. */
export function providerTestMode(id: OptionsProviderId | null): boolean {
  if (id === "alpaca") return alpacaConfig().optionsFeed !== "opra";
  return false;
}
