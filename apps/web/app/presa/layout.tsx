import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Presă", description: "Ce scrie presa din România despre creatorii urmăriți: titlul, extrasul și linkul articolului." };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
