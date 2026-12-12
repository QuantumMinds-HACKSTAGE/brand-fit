"use client";

import Link from "next/link";
import type { ReactNode } from "react";

const TABS = [
  { key: "detalii", label: "Clasament", href: (id: string) => `/campaigns/${id}` },
  { key: "graf", label: "Graf", href: (id: string) => `/campaigns/${id}/graf` },
] as const;

/** Antetul comun al paginilor unei campanii: titlul, starea și cele două vederi (06-frontend.md). */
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
    <div>
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between md:gap-8">
        <div className="min-w-0">
          <Link href="/campaigns" className="-my-2 inline-flex h-11 items-center text-sm text-muted hover:text-ink md:my-0 md:h-auto">
            Toate campaniile
          </Link>
          <h1 className="text-2xl leading-tight font-semibold text-balance text-ink">{name ?? "…"}</h1>
          {(meta || active === false) && (
            <div className="mt-1 text-sm text-muted">
              {active === false && <span className="text-check">Inactivă, deci nu mai e urmărită. </span>}
              {meta}
            </div>
          )}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <nav className="mt-2 flex gap-5 border-b border-line md:mt-3">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={t.href(id)}
            aria-current={tab === t.key ? "page" : undefined}
            className={`flex h-11 items-center border-b-2 text-sm ${tab === t.key ? "border-ink font-medium text-ink" : "border-transparent text-muted hover:text-ink"}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
