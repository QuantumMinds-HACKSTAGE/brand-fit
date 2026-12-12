"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Pill } from "../ui";

const TABS = [
  { key: "detalii", label: "Brief și clasament", href: (id: string) => `/campaigns/${id}` },
  { key: "graf", label: "Graf", href: (id: string) => `/campaigns/${id}/graf` },
] as const;

/** Antetul comun al paginilor unei campanii: titlul, starea și tab-urile (06-frontend.md). */
export function CampaignHeader({
  id,
  name,
  active,
  tab,
  meta,
  actions,
}: {
  id: string;
  name?: string;
  active?: boolean;
  tab: (typeof TABS)[number]["key"];
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <Link href="/campaigns" className="text-xs text-slate-500 hover:text-slate-900">
            ← Campanii
          </Link>
          <h1 className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight text-slate-900">
            <span className="truncate">{name ?? "…"}</span>
            {active != null && <Pill tone={active ? "emerald" : "slate"}>{active ? "activă" : "inactivă"}</Pill>}
          </h1>
          {meta && <div className="mt-0.5 text-sm text-slate-500">{meta}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <nav className="flex gap-1 border-b border-slate-200">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={t.href(id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium transition ${
              tab === t.key ? "border-slate-900 text-slate-900" : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
