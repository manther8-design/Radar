"use client";

import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { safeLocalStorage } from "@/lib/store/safeStorage";
import { DEFAULT_RISK_CONFIG, type RiskConfig } from "@/lib/engine/v4/riskEngine";

interface RiskStoreState extends RiskConfig {
  updateRisk: (patch: Partial<RiskConfig>) => void;
  resetRisk: () => void;
}

export const useRiskStore = create<RiskStoreState>()(
  persist(
    (set) => ({
      ...DEFAULT_RISK_CONFIG,
      updateRisk: (patch) => set((s) => ({ ...s, ...patch })),
      resetRisk: () => set({ ...DEFAULT_RISK_CONFIG }),
    }),
    {
      name: "oft-risk-config-v1",
      storage: createJSONStorage(() => safeLocalStorage),
      skipHydration: true,
    },
  ),
);
