// Imaginile de previzualizare (OpenGraph) ale paginilor: un banner lat de 1200 × 630, care ocupă toată lățimea cardului
// pe Facebook, Discord și WhatsApp. Textul e scris în imagine cu Poppins (fișiere TTF din public/og: generatorul nu
// citește woff2), iar pozele vin de la API, ca să nu depindă de internet.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import type { ReactNode } from "react";

export const OG_SIZE = { width: 1200, height: 630 };
export const OG_TYPE = "image/png";
const API = process.env.API_ORIGIN ?? "http://127.0.0.1:4000";

const fonts = (async () => {
  const f = (name: string) => readFile(join(process.cwd(), "public/og", name));
  const [regular, semi, bold] = await Promise.all([f("Poppins-Regular.ttf"), f("Poppins-SemiBold.ttf"), f("Poppins-Bold.ttf")]);
  return [
    { name: "Poppins", data: regular, weight: 400 as const, style: "normal" as const },
    { name: "Poppins", data: semi, weight: 600 as const, style: "normal" as const },
    { name: "Poppins", data: bold, weight: 700 as const, style: "normal" as const },
  ];
})();

/** O imagine de la API, ca data URL; null dacă lipsește. */
export async function mediaData(path: string | null | undefined) {
  if (!path) return null;
  try {
    const res = await fetch(`${API}${path}`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    return `data:${res.headers.get("content-type") ?? "image/jpeg"};base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`;
  } catch {
    return null;
  }
}

export const INK = "#15171c";
export const MUTED = "#666b78";
export const COBALT = "#2f5bea";
export const FLAG = "#d62839";

const icon = readFile(join(process.cwd(), "public/icon.png")).then((b) => `data:image/png;base64,${b.toString("base64")}`);

/** Cadrul comun: conținutul paginii, iar jos o bandă cu marca și adresa. */
export async function banner(content: ReactNode) {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#ffffff", color: INK, fontFamily: "Poppins" }}>
        <div style={{ flex: 1, display: "flex", minHeight: 0 }}>{content}</div>
        <div style={{ height: 84, display: "flex", alignItems: "center", gap: 16, padding: "0 56px", borderTop: "2px solid #e8eaee" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={await icon} width={44} height={44} style={{ borderRadius: 10 }} alt="" />
          <span style={{ fontSize: 30, fontWeight: 700 }}>Brand-Fit</span>
          <span style={{ marginLeft: "auto", fontSize: 26, color: MUTED }}>brandfit.algoritmus.ro</span>
        </div>
      </div>
    ),
    { ...OG_SIZE, fonts: await fonts, headers: { "cache-control": "public, max-age=3600, s-maxage=3600" } },
  );
}

export const cut = (s: string | null | undefined, n: number) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= n) return t;
  // tăiat la un cuvânt întreg, nu în mijlocul lui
  const head = t.slice(0, n - 1);
  const space = head.lastIndexOf(" ");
  return `${(space > n * 0.6 ? head.slice(0, space) : head).replace(/[\s,.;:–-]+$/, "")}…`;
};

/** Inițialele, când nu avem poză. */
export function Initials({ name, size }: { name: string; size: number }) {
  const ini = name.replace(/^@/, "").split(/[\s._]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
  return (
    <div style={{ width: size, height: size, borderRadius: size, background: "#e8eaee", display: "flex", alignItems: "center", justifyContent: "center", fontSize: size * 0.36, fontWeight: 600, color: MUTED }}>
      {ini}
    </div>
  );
}
