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
    <aside className="flex w-80 shrink-0 flex-col border-r border-slate-200 bg-slate-50">
      <div className="flex items-center justify-between px-4 pb-3 pt-4">
        <Link href="/" className="text-lg font-semibold tracking-tight text-slate-900">
          brand<span className="text-emerald-600">-fit</span>
        </Link>
        {badge && <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${badge.cls}`}>{badge.label}</span>}
      </div>
      <nav className="flex gap-1 px-3">
        {NAV.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            className={`flex-1 rounded-lg px-2 py-1.5 text-center text-sm font-medium transition ${
              n.match(pathname) ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200" : "text-slate-600 hover:bg-white/70 hover:text-slate-900"
            }`}
          >
            {n.label}
          </Link>
        ))}
      </nav>
      <div className="mt-3 border-t border-slate-200" />
      <ActivityPanel />
    </aside>
  );
}
