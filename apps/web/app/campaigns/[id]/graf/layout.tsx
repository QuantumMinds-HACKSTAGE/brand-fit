import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Graful campaniei", description: "Creatorii și legăturile dintre ei, colorați după scorul campaniei." };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
