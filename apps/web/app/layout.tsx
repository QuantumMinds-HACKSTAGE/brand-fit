import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { TopBar } from "@/components/TopBar";
import { SITE_URL } from "@/lib/ssr";
import { Providers } from "./providers";
import "./globals.css";

// Poppins, din fișiere locale, ca site-ul să meargă și fără internet (06). Două seturi, ca la Google Fonts:
// latin, apoi latin-ext pentru ă, ș, ț.
const poppins = localFont({
  variable: "--font-poppins",
  display: "swap",
  adjustFontFallback: false,
  src: [
    { path: "./fonts/poppins-400-latin.woff2", weight: "400" },
    { path: "./fonts/poppins-500-latin.woff2", weight: "500" },
    { path: "./fonts/poppins-600-latin.woff2", weight: "600" },
    { path: "./fonts/poppins-700-latin.woff2", weight: "700" },
  ],
});
const poppinsExt = localFont({
  variable: "--font-poppins-ext",
  display: "swap",
  adjustFontFallback: false,
  src: [
    { path: "./fonts/poppins-400-latin-ext.woff2", weight: "400" },
    { path: "./fonts/poppins-500-latin-ext.woff2", weight: "500" },
    { path: "./fonts/poppins-600-latin-ext.woff2", weight: "600" },
    { path: "./fonts/poppins-700-latin-ext.woff2", weight: "700" },
  ],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "Brand-Fit", template: "%s | Brand-Fit" },
  description: "Verifică influencerii înainte de o colaborare: clipurile lor, ce s-a găsit în ele și cu cine apar, cu dovezi.",
  applicationName: "Brand-Fit",
  openGraph: { siteName: "Brand-Fit", locale: "ro_RO", type: "website" },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#ffffff" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ro" className={`${poppins.variable} ${poppinsExt.variable}`}>
      <body>
        <Providers>
          <TopBar />
          <main className="relative pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">{children}</main>
        </Providers>
      </body>
    </html>
  );
}
