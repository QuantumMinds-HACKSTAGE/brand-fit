// Imaginea implicită pentru linkurile trimise mai departe (1200 × 630), făcută la build.
// Fontul implicit nu are ă, ș, ț: textul e ales fără ele.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const alt = "Brand-Fit";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function Image() {
  const icon = `data:image/png;base64,${(await readFile(join(process.cwd(), "public/icon.png"))).toString("base64")}`;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", padding: 96, background: "#ffffff", color: "#15171c" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={icon} width={112} height={112} style={{ borderRadius: 24 }} alt="" />
          <span style={{ fontSize: 96, fontWeight: 700, letterSpacing: -3 }}>Brand-Fit</span>
        </div>
        <span style={{ marginTop: 40, fontSize: 48, color: "#666b78" }}>Dovezi din clipuri, nu impresii.</span>
        <span style={{ marginTop: 72, fontSize: 30, color: "#2f5bea" }}>brandfit.algoritmus.ro</span>
      </div>
    ),
    size,
  );
}
