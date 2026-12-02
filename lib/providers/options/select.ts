/** SERVER-ONLY: which options provider serves the API routes. */
import { alpacaConfig } from "@/lib/providers/alpaca/server";
import { massiveConfig } from "./massiveServer";

export type OptionsProviderId = "alpaca" | "massive";

export function activeOptionsProvider(): OptionsProviderId | null {
  const pref = process.env.OPTIONS_PROVIDER;
  const alpaca = alpacaConfig().configured, massive = massiveConfig().configured;
  if (pref === "alpaca" && alpaca) return "alpaca";
  if (pref === "massive" && massive) return "massive";
  if (alpaca) return "alpaca";
  if (massive) return "massive";
  return null;
}

/** Free / indicative feeds are flagged as TEST so their signals never mix with real statistics. */
export function providerTestMode(id: OptionsProviderId | null): boolean {
  if (id === "alpaca") return alpacaConfig().optionsFeed !== "opra";
  return false;
}
