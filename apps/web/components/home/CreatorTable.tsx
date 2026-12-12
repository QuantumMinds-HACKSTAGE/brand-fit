"use client";

// Vederea cu toate cifrele: tabel sortabil pe desktop, listă pe telefon.

import Link from "next/link";
import { PLATFORM_LABEL, accountStatus, fmtAgo, fmtCount, fmtPct, fmtScore } from "@/lib/format";
import { CreatorPhoto } from "./CreatorPhoto";
import { Finding } from "./Gallery";
import { count, type Row } from "./signals";
import { ANOMALY_MIN, lastUpdate, type SortKey } from "./sort";

const viewsSeries = (r: Row) => [...r.videos].sort((a, b) => a.postedAt.localeCompare(b.postedAt)).map((v) => Number((v.metrics as { views?: number } | null)?.views ?? 0));
const alertTone = (r: Row) => (r.alerts.some((a) => a.severity === "MARE") ? "text-flag" : "text-check");

function ViewsLine({ values }: { values: number[] }) {
  if (values.length < 2) return <span className="text-muted">–</span>;
  const max = Math.max(...values) || 1;
  const d = values.map((v, i) => `${i ? "L" : "M"}${((i / (values.length - 1)) * 78 + 1).toFixed(1)},${(21 - (v / max) * 18).toFixed(1)}`).join("");
  return (
    <svg width={80} height={24} viewBox="0 0 80 24" className="ml-auto block" role="img" aria-label={`Vizualizări pe ultimele ${values.length} clipuri, maxim ${fmtCount(max)}`}>
      <path d={d} fill="none" stroke="var(--color-cobalt)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

const COLS: { key?: SortKey; label: string; title?: string }[] = [
  { key: "followers", label: "Urmăritori" },
  { label: "Ultimele clipuri", title: "Vizualizările ultimelor 12 clipuri" },
  { key: "views", label: "Vizualizări", title: "Mediana pe clip" },
  { key: "er", label: "Engagement", title: "Reacții împărțite la vizualizări" },
  { label: "Anomalii", title: "Cât de neobișnuit arată engagementul, 0–1. Un lucru de verificat, nu o acuzație." },
  { label: "Clipuri citite" },
];

export function CreatorTable({ rows, flag, sort, dir, onSort }: { rows: Row[]; flag?: string; sort: SortKey; dir: 1 | -1; onSort: (k: SortKey) => void }) {
  const head = (key: SortKey | undefined, label: string, title?: string) =>
    key ? (
      <button onClick={() => onSort(key)} title={title} className={`whitespace-nowrap hover:text-ink ${sort === key ? "text-ink" : ""}`}>
        {label}
        {sort === key && <span aria-hidden> {dir === 1 ? "↑" : "↓"}</span>}
      </button>
    ) : (
      <span title={title} className="whitespace-nowrap">
        {label}
      </span>
    );
  const ariaSort = (key?: SortKey) => (key && sort === key ? (dir === 1 ? "ascending" : "descending") : undefined);

  return (
    <>
      <ul className="-mt-3 divide-y divide-line border-b border-line md:hidden">
        {rows.map((r) => {
          const st = accountStatus(r);
          return (
            <li key={r.id}>
              <Link href={`/influencer/${r.id}`} className="flex gap-3 py-3">
                <CreatorPhoto handle={r.handle} name={r.displayName} hasPhoto={st.key !== "external"} className="w-18 self-start rounded-lg" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="truncate text-sm font-semibold text-ink">{r.displayName || r.handle}</span>
                    {r.alerts.length > 0 && <span className={`shrink-0 text-xs font-medium ${alertTone(r)}`}>{count(r.alerts.length, "alertă", "alerte")}</span>}
                  </span>
                  {st.key === "analyzed" && (
                    <span className="mt-1 grid grid-cols-3 gap-2 text-xs text-muted">
                      {(
                        [
                          [fmtCount(r.followers || null), "urmăritori"],
                          [fmtCount(r.metrics?.medianViews), "vizualizări"],
                          [fmtPct(r.metrics?.engagementRate), "engagement"],
                        ] as const
                      ).map(([v, l]) => (
                        <span key={l} className="min-w-0">
                          <span className="block text-sm font-medium tabular-nums text-ink">{v}</span>
                          <span className="block truncate">{l}</span>
                        </span>
                      ))}
                    </span>
                  )}
                  <span className="mt-1.5 block text-xs leading-[1.45]">
                    <Finding r={r} flag={flag} />
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>

      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-right text-xs text-muted [&>th]:py-2.5 [&>th]:font-medium">
              <th className="pr-4 text-left" aria-sort={ariaSort("handle")}>
                {head("handle", "Influencer")}
              </th>
              {COLS.map((c) => (
                <th key={c.label} className="px-3" aria-sort={ariaSort(c.key)}>
                  {head(c.key, c.label, c.title)}
                </th>
              ))}
              <th className="px-3 text-left" aria-sort={ariaSort("flags")}>
                {head("flags", "Găsit în clipuri")}
              </th>
              <th className="px-3" aria-sort={ariaSort("alerts")}>
                {head("alerts", "Alerte")}
              </th>
              <th className="pl-3" aria-sort={ariaSort("updated")}>
                {head("updated", "Actualizat")}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => {
              const st = accountStatus(r);
              const odd = (r.metrics?.anomalyScore ?? 0) >= ANOMALY_MIN;
              return (
                <tr key={r.id} className="text-right tabular-nums hover:bg-wash">
                  <td className="py-2 pr-4 text-left">
                    <Link href={`/influencer/${r.id}`} className="flex items-center gap-3">
                      <CreatorPhoto handle={r.handle} name={r.displayName} hasPhoto={st.key !== "external"} className="w-11 rounded-md" />
                      <span className="max-w-52 min-w-0">
                        <span className="block truncate font-medium text-ink">{r.displayName || r.handle}</span>
                        <span className="block truncate text-xs text-muted">
                          @{r.handle}
                          {r.platform !== "TIKTOK" && `, ${PLATFORM_LABEL[r.platform]}`}
                          {r.inRoster && ", în roster"}
                        </span>
                      </span>
                    </Link>
                  </td>
                  <td className="px-3">{fmtCount(r.followers || null)}</td>
                  <td className="px-3">
                    <ViewsLine values={viewsSeries(r)} />
                  </td>
                  <td className="px-3">{fmtCount(r.metrics?.medianViews)}</td>
                  <td className="px-3">{fmtPct(r.metrics?.engagementRate)}</td>
                  <td className={`px-3 ${odd ? "font-medium text-check" : ""}`} title={odd ? "De verificat" : undefined}>
                    {fmtScore(r.metrics?.anomalyScore)}
                  </td>
                  <td className="px-3">{!r.tracked ? "–" : r.processedCount === r.videoCount ? r.processedCount : `${r.processedCount} din ${r.videoCount}`}</td>
                  <td className="max-w-60 px-3 text-left text-xs">
                    <Finding r={r} flag={flag} />
                  </td>
                  <td className={`px-3 ${r.alerts.length ? `font-semibold ${alertTone(r)}` : "text-muted"}`}>{r.alerts.length}</td>
                  <td className="pl-3 text-xs whitespace-nowrap text-muted">{fmtAgo(lastUpdate(r))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
