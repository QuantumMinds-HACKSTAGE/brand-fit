import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Adaugă influencer", description: "Adaugă un cont de urmărit și întrebările la care vrei răspuns din clipurile lui." };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
