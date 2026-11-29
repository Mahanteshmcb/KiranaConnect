import type { ReactNode } from "react";
import { Shell } from "@/app/components/shell";

export default function MarketLayout({ children }:{ children:ReactNode }) {
  return <><Shell />{children}</>;
}
