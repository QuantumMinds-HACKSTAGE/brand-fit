// Etichetele OpenGraph comune: o pagină de creator sau de clip arată poza lui când linkul e trimis mai departe.

import type { Metadata } from "next";
import { SITE_URL } from "./ssr";

/** Titlul și descrierea; imaginea vine din opengraph-image.tsx al rutei (banner lat), deci cardul e mare peste tot. */
export function pageMeta({ title, description, path }: { title: string; description: string; path: string }): Metadata {
  const url = `${SITE_URL}${path}`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, siteName: "Brand-Fit", locale: "ro_RO", type: "website" },
    twitter: { card: "summary_large_image", title, description },
  };
}

export const clip = (s: string | null | undefined, n = 180) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};
