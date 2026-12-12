import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Monitorizare", description: "Rulările monitorizării, alertele și raportul săptămânal." };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
