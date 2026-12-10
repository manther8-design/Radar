import type { Metadata } from "next";
import OptionsStandalone from "@/components/OptionsStandalone";

export const metadata: Metadata = { title: "ماسح الخيارات · stockflow" };

export default function OptionsPage() {
  return <OptionsStandalone />;
}
