// Etichetele OpenGraph comune: o pagină de creator sau de clip arată poza lui când linkul e trimis mai departe.

import type { Metadata } from "next";
import { SITE_URL } from "./ssr";

export function pageMeta({ title, description, image, imageSize, path }: { title: string; description: string; image?: string | null; imageSize?: [number, number]; path: string }): Metadata {
  const url = `${SITE_URL}${path}`;
  const images = image ? [{ url: `${SITE_URL}${image}`, ...(imageSize && { width: imageSize[0], height: imageSize[1] }), alt: title }] : undefined;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, siteName: "Brand-Fit", locale: "ro_RO", type: "website", ...(images && { images }) },
    twitter: { card: image && imageSize && imageSize[0] > imageSize[1] ? "summary_large_image" : "summary", title, description, ...(images && { images }) },
  };
}

export const clip = (s: string | null | undefined, n = 180) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};
