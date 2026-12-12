"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { DATA_MODE } from "@/lib/urql";
import { ActivityPanel } from "./activity/ActivityPanel";

// Graful nu mai e o pagină separată: se deschide din fiecare campanie (06-frontend.md).
const NAV = [
  { href: "/", label: "Influenceri", match: (p: string) => p === "/" || p.startsWith("/influencer") },
  { href: "/campaigns", label: "Campanii", match: (p: string) => p.startsWith("/campaigns") },
  { href: "/monitoring", label: "Monitorizare", match: (p: string) => p.startsWith("/monitoring") },
  { href: "/presa", label: "Presă", match: (p: string) => p.startsWith("/presa") },
];

const MODE_BADGE = {
  mocks: { label: "date mock", cls: "bg-amber-100 text-amber-800" },
  demo_cache: { label: "demo cache", cls: "bg-violet-100 text-violet-800" },
  api: null,
} as const;

export function Sidebar() {
  const pathname = usePathname();
  const badge = MODE_BADGE[DATA_MODE];
  return (
    <aside className="flex w-80 shrink-0 flex-col border-r border-line bg-white">
      {/* logo-ul are textul alb: stă pe banda închisă (brand) */}
      <div className="m-3 mb-3 flex items-center justify-between rounded-2xl bg-ink px-3 py-3">
        <Link href="/" aria-label="Brand-Fit, pagina principală">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo.png" alt="Brand-Fit" width={688} height={160} className="h-9 w-auto" />
        </Link>
        {badge && <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}>{badge.label}</span>}
      </div>
      <nav className="grid grid-cols-2 gap-1 px-3">
        {NAV.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            className={`rounded-full px-2 py-1.5 text-center text-sm font-medium transition ${
              n.match(pathname) ? "bg-ink text-white" : "text-muted hover:bg-canvas hover:text-ink"
            }`}
          >
            {n.label}
          </Link>
        ))}
      </nav>
      <div className="mt-3 border-t border-line" />
      <ActivityPanel />
    </aside>
  );
}
