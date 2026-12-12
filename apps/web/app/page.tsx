"use client";

// Pagina principală: influencerii urmăriți, cu starea analizei, metricile și alertele, plus „Adaugă influencer”.

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo } from "react";
import { useQuery } from "urql";
import { InfluencersPageDocument, type InfluencersPageQuery } from "@/gql/graphql";
import { useRefetchOnActivity } from "@/components/activity/ActivityContext";
import { AddInfluencerForm } from "@/components/influencers/AddInfluencerForm";
import { Card, ErrorBox, Hint, Loading, Pill } from "@/components/ui";
import { PLATFORM_LABEL, accountStatus, fmtAgo, fmtCount, fmtPct, fmtScore } from "@/lib/format";

type Row = InfluencersPageQuery["influencers"][number];

const STATUS_FILTERS = [
  { key: "tracked", label: "Urmăriți" },
  { key: "analyzed", label: "Analizați" },
  { key: "pending", label: "În coadă / procesare" },
  { key: "external", label: "Externi" },
  { key: "all", label: "Toți" },
] as const;

type SortKey = "handle" | "followers" | "clips" | "views" | "er" | "anomaly" | "dossier" | "alerts" | "updated";

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <InfluencersPage />
    </Suspense>
  );
}

function lastUpdate(r: Row) {
  return r.dossier.reduce((m, d) => (d.updatedAt > m ? d.updatedAt : m), r.addedAt);
}

function dossierCoverage(r: Row) {
  const llm = r.dossier.filter((d) => d.criterion.source === "LLM");
  return { withInfo: llm.filter((d) => d.status === "ARE_INFORMATII").length, total: llm.length };
}

const SORT_VALUE: Record<SortKey, (r: Row) => number | string> = {
  handle: (r) => r.handle,
  followers: (r) => r.followers ?? -1,
  clips: (r) => r.processedCount,
  views: (r) => r.metrics?.medianViews ?? -1,
  er: (r) => r.metrics?.engagementRate ?? -1,
  anomaly: (r) => r.metrics?.anomalyScore ?? -1,
  dossier: (r) => dossierCoverage(r).withInfo,
  alerts: (r) => r.alerts.length,
  updated: (r) => lastUpdate(r),
};

function InfluencersPage() {
  const sp = useSearchParams();
  const router = useRouter();
  const q = sp.get("q") ?? "";
  const status = (sp.get("stare") ?? "tracked") as (typeof STATUS_FILTERS)[number]["key"];
  const roster = sp.get("roster") ?? "";
  const platform = sp.get("platforma") ?? "";
  const sort = (sp.get("sort") ?? "alerts") as SortKey;
  const dir = sp.get("dir") === "asc" ? 1 : -1;

  const setParams = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) v ? p.set(k, v) : p.delete(k);
    router.replace(p.size ? `/?${p}` : "/");
  };

  const [{ data, fetching, error }, refetch] = useQuery({ query: InfluencersPageDocument });
  useRefetchOnActivity(refetch);
  const all = useMemo(() => data?.influencers ?? [], [data]);

  const counts = useMemo(() => {
    const st = all.map((r) => accountStatus(r).key);
    return {
      tracked: all.filter((r) => r.tracked).length,
      analyzed: st.filter((s) => s === "analyzed").length,
      pending: st.filter((s) => s === "queued" || s === "processing").length,
      external: st.filter((s) => s === "external").length,
      alerts: all.reduce((n, r) => n + r.alerts.length, 0),
      roster: all.filter((r) => r.inRoster).length,
    };
  }, [all]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase().replace(/^@/, "");
    const filtered = all.filter((r) => {
      const s = accountStatus(r).key;
      if (status === "tracked" && !r.tracked) return false;
      if (status === "analyzed" && s !== "analyzed") return false;
      if (status === "pending" && s !== "queued" && s !== "processing") return false;
      if (status === "external" && s !== "external") return false;
      if (roster === "da" && !r.inRoster) return false;
      if (roster === "nu" && r.inRoster) return false;
      if (platform && r.platform !== platform) return false;
      if (needle && !r.handle.toLowerCase().includes(needle) && !(r.displayName ?? "").toLowerCase().includes(needle)) return false;
      return true;
    });
    const val = SORT_VALUE[sort] ?? SORT_VALUE.alerts;
    return filtered.sort((a, b) => {
      const x = val(a);
      const y = val(b);
      const c = typeof x === "string" ? x.localeCompare(y as string) : x - (y as number);
      return c !== 0 ? c * dir : (b.followers ?? 0) - (a.followers ?? 0) || a.handle.localeCompare(b.handle);
    });
  }, [all, q, status, roster, platform, sort, dir]);

  const th = (key: SortKey, labelText: string, hint?: string, align: "left" | "right" = "right") => (
    <th className={`px-3 py-2 font-medium ${align === "right" ? "text-right" : "text-left"}`}>
      <button
        type="button"
        onClick={() => setParams({ sort: key, dir: sort === key && dir === -1 ? "asc" : null })}
        className={`inline-flex items-center gap-1 hover:text-slate-900 ${sort === key ? "text-slate-900" : ""}`}
        title={hint}
      >
        {labelText}
        {sort === key && <span aria-hidden>{dir === -1 ? "↓" : "↑"}</span>}
      </button>
    </th>
  );

  return (
    <div className="mx-auto grid max-w-[1500px] gap-6 p-6 xl:grid-cols-[minmax(0,1fr)_400px]">
      <div className="min-w-0 space-y-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Influenceri</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {counts.tracked} urmăriți · {counts.analyzed} analizați · {counts.pending} în coadă sau procesare · {counts.roster} în roster · {counts.external} externi
            (apar doar în relațiile altora) · {counts.alerts} alerte necitite
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            value={q}
            onChange={(e) => setParams({ q: e.target.value || null })}
            placeholder="Caută după handle sau nume"
            className="w-64 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-200"
          />
          <div className="flex rounded-lg border border-slate-200 bg-white p-0.5">
            {STATUS_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setParams({ stare: f.key === "tracked" ? null : f.key })}
                className={`rounded-md px-2.5 py-1 text-sm ${status === f.key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <select value={roster} onChange={(e) => setParams({ roster: e.target.value || null })} className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm" aria-label="Roster">
            <option value="">Roster: toți</option>
            <option value="da">Doar roster</option>
            <option value="nu">În afara rosterului</option>
          </select>
          <select value={platform} onChange={(e) => setParams({ platforma: e.target.value || null })} className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm" aria-label="Platformă">
            <option value="">Toate platformele</option>
            {Object.entries(PLATFORM_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <span className="ml-auto text-xs text-slate-500">{rows.length} rânduri</span>
        </div>

        <ErrorBox error={error} />
        {fetching && !data && <Loading />}

        {data && (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                <tr>
                  {th("handle", "Influencer", undefined, "left")}
                  <th className="px-3 py-2 text-left font-medium">Stare</th>
                  {th("followers", "Followeri")}
                  {th("clips", "Clipuri", "Clipuri procesate din totalul descărcat")}
                  {th("views", "Views med.", "Mediana views pe ultimele 20 de clipuri")}
                  {th("er", "ER", "Engagement rate = (likes + comentarii + share-uri) / views")}
                  {th("anomaly", "Anomalii", "Anomalii de engagement, scor 0–1. Un semnal de verificat, nu o acuzație.")}
                  {th("dossier", "Dosar", "Criterii din clipuri care au cel puțin o dovadă")}
                  <th className="px-3 py-2 text-right font-medium" title="Criterii urmărite pentru acest cont">
                    Urmărite
                  </th>
                  <th className="px-3 py-2 text-left font-medium" title="Verificarea de fond: semnale găsite în clipuri (standard și din brief)">
                    Verificare
                  </th>
                  {th("alerts", "Alerte", "Alerte necitite")}
                  {th("updated", "Actualizat")}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => {
                  const st = accountStatus(r);
                  const cov = dossierCoverage(r);
                  const severe = r.alerts.some((a) => a.severity === "MARE");
                  return (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2">
                        <Link href={`/influencer/${r.id}`} className="font-medium text-slate-900 hover:underline">
                          @{r.handle}
                        </Link>
                        <div className="text-xs text-slate-500">
                          {r.displayName ? `${r.displayName} · ` : ""}
                          {PLATFORM_LABEL[r.platform]}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <span className="flex flex-wrap gap-1">
                          <Pill tone={st.tone}>{st.label}</Pill>
                          {r.inRoster && <Pill tone="sky">roster</Pill>}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtCount(r.followers)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {r.tracked ? (
                          <>
                            {r.processedCount}
                            <span className="text-slate-400">/{r.videoCount}</span>
                          </>
                        ) : (
                          <span className="text-slate-300">–</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtCount(r.metrics?.medianViews)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtPct(r.metrics?.engagementRate)}</td>
                      <td className={`px-3 py-2 text-right tabular-nums ${(r.metrics?.anomalyScore ?? 0) >= 0.4 ? "font-semibold text-amber-700" : ""}`}>
                        {fmtScore(r.metrics?.anomalyScore)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {cov.total ? (
                          <span title={`${cov.withInfo} din ${cov.total} criterii din clipuri au dovezi`}>
                            {cov.withInfo}
                            <span className="text-slate-400">/{cov.total}</span>
                          </span>
                        ) : (
                          <span className="text-slate-300">–</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.customCriteria.length || <span className="text-slate-300">0</span>}</td>
                      <td className="px-3 py-2">
                        <CheckCell r={r} />
                      </td>
                      <td className="px-3 py-2 text-right">
                        {r.alerts.length > 0 ? (
                          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${severe ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-800"}`}>{r.alerts.length}</span>
                        ) : (
                          <span className="text-slate-300">0</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right text-xs text-slate-500">{fmtAgo(lastUpdate(r))}</td>
                    </tr>
                  );
                })}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={12} className="px-3 py-8 text-center text-sm text-slate-500">
                      Niciun influencer pentru filtrele alese.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Card
        title="Adaugă influencer"
        actions={<Hint text="Contul intră în lista conturilor urmărite: clipurile se descarcă, se transcriu și se procesează, apoi apare dosarul." />}
        className="self-start xl:sticky xl:top-6"
      >
        <AddInfluencerForm onAdded={() => refetch({ requestPolicy: "network-only" })} />
      </Card>
    </div>
  );
}

// Coloana „Verificare”: câte semnale a găsit verificarea de fond; detaliile sunt pe pagina contului
function CheckCell({ r }: { r: Row }) {
  const c = r.backgroundCheck;
  if (c.status === "PENDING") return r.tracked ? <span className="text-xs text-slate-500">în așteptare</span> : <span className="text-slate-300">–</span>;
  const hits = c.items.filter((i) => i.search && i.search.status !== "DECLINED" && i.search.matches.length > 0);
  if (!hits.length) return <span className="text-xs text-emerald-700">nimic găsit</span>;
  return (
    <span title={hits.map((h) => h.label).join(", ")} className="text-xs">
      <span className="rounded-full bg-rose-100 px-2 py-0.5 font-semibold text-rose-800">{hits.length}</span>{" "}
      <span className="text-slate-600">
        {hits
          .slice(0, 2)
          .map((h) => (h.source === "brief" ? "brief" : h.label.toLowerCase()))
          .join(", ")}
        {hits.length > 2 && "…"}
      </span>
    </span>
  );
}
