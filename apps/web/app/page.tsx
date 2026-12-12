"use client";

// Pagina principală, ca un panou de casting: fiecare cont e un card cu avatar, audiența, evoluția view-urilor
// și flag-urile găsite de verificarea de fond. Tabelul complet rămâne la un click („Tabel”).

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { useQuery } from "urql";
import { InfluencersPageDocument, type InfluencersPageQuery } from "@/gql/graphql";
import { useRefetchOnActivity } from "@/components/activity/ActivityContext";
import { AddInfluencerForm } from "@/components/influencers/AddInfluencerForm";
import { Button, ErrorBox, Loading } from "@/components/ui";
import { Avatar, Drawer, FLAG_KEYS, FLAG_META, FlagDots, SegmentBar, Sparkline, foundFlags, type AvatarState } from "@/components/visual";
import { PLATFORM_LABEL, accountStatus, fmtAgo, fmtCount, fmtPct, fmtScore } from "@/lib/format";

type Row = InfluencersPageQuery["influencers"][number];

const STATUS_FILTERS = [
  { key: "tracked", label: "Urmăriți" },
  { key: "analyzed", label: "Analizați" },
  { key: "pending", label: "În coadă" },
  { key: "external", label: "Externi" },
  { key: "all", label: "Toți" },
] as const;

const STATE_COLOR = { analyzed: "#10b981", processing: "#0ea5e9", queued: "#7dd3fc", external: "#cbd5e1" } as const;
const STATE_LABEL = { analyzed: "analizați", processing: "în procesare", queued: "în coadă", external: "externi" } as const;

type SortKey = "handle" | "followers" | "views" | "er" | "flags" | "alerts" | "updated";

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

const viewsSeries = (r: Row) =>
  [...r.videos].sort((a, b) => a.postedAt.localeCompare(b.postedAt)).map((v) => Number((v.metrics as { views?: number } | null)?.views ?? 0));

const SORT_VALUE: Record<SortKey, (r: Row) => number | string> = {
  handle: (r) => r.handle,
  followers: (r) => r.followers ?? -1,
  views: (r) => r.metrics?.medianViews ?? -1,
  er: (r) => r.metrics?.engagementRate ?? -1,
  flags: (r) => foundFlags(r.backgroundCheck)?.size ?? -1,
  alerts: (r) => r.alerts.length,
  updated: (r) => lastUpdate(r),
};

const SORTS: { key: SortKey; label: string }[] = [
  { key: "alerts", label: "alerte" },
  { key: "flags", label: "flag-uri" },
  { key: "followers", label: "followeri" },
  { key: "views", label: "views" },
  { key: "er", label: "engagement" },
  { key: "updated", label: "actualizare" },
  { key: "handle", label: "nume" },
];

function InfluencersPage() {
  const sp = useSearchParams();
  const router = useRouter();
  const q = sp.get("q") ?? "";
  const status = (sp.get("stare") ?? "tracked") as (typeof STATUS_FILTERS)[number]["key"];
  const roster = sp.get("roster") ?? "";
  const platform = sp.get("platforma") ?? "";
  const flag = sp.get("flag") ?? "";
  const view = sp.get("vedere") === "tabel" ? "tabel" : "carduri";
  const sort = (sp.get("sort") ?? "alerts") as SortKey;
  const dir = sp.get("dir") === "asc" ? 1 : -1;
  const [adding, setAdding] = useState(false);

  const setParams = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) v ? p.set(k, v) : p.delete(k);
    router.replace(p.size ? `/?${p}` : "/");
  };

  const [{ data, fetching, error }, refetch] = useQuery({ query: InfluencersPageDocument });
  useRefetchOnActivity(refetch);
  const all = useMemo(() => data?.influencers ?? [], [data]);

  const overview = useMemo(() => {
    const st = all.map((r) => accountStatus(r).key);
    const flagAccounts = new Map<string, number>();
    for (const r of all) for (const k of foundFlags(r.backgroundCheck)?.keys() ?? []) if (FLAG_META[k]) flagAccounts.set(k, (flagAccounts.get(k) ?? 0) + 1);
    const alerts = all.flatMap((r) => r.alerts);
    return {
      states: (["analyzed", "processing", "queued", "external"] as const).map((k) => ({ key: k, value: st.filter((s) => s === k).length, color: STATE_COLOR[k], label: STATE_LABEL[k] })),
      tracked: all.filter((r) => r.tracked).length,
      checked: all.filter((r) => r.backgroundCheck.status === "DONE").length,
      flags: FLAG_KEYS.map((k) => ({ key: k, n: flagAccounts.get(k) ?? 0 })).sort((a, b) => b.n - a.n),
      alerts: { total: alerts.length, mare: alerts.filter((a) => a.severity === "MARE").length, medie: alerts.filter((a) => a.severity === "MEDIE").length },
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
      if (platform && r.platform !== platform) return false;
      if (flag && !foundFlags(r.backgroundCheck)?.has(flag)) return false;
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
  }, [all, q, status, roster, platform, flag, sort, dir]);

  const maxFlag = Math.max(1, ...overview.flags.map((f) => f.n));

  return (
    <div className="mx-auto max-w-[1500px] space-y-6 p-6 lg:p-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-semibold tracking-tight text-ink">Influenceri</h1>
          <p className="mt-1 text-sm text-muted">
            {overview.tracked} conturi urmărite, {overview.checked} verificate
          </p>
        </div>
        <Button onClick={() => setAdding(true)} className="px-5 py-2.5 text-[15px]">
          <span className="text-lg leading-none">+</span> Adaugă influencer
        </Button>
      </header>

      {data && (
        <section className="grid gap-4 md:grid-cols-[1fr_1.6fr_0.8fr]">
          <div className="rounded-2xl border border-line bg-white p-5">
            <h2 className="text-[15px] font-semibold text-ink">Conturi</h2>
            <p className="mt-1 mb-2 font-display text-4xl font-semibold tabular-nums">{all.length}</p>
            <SegmentBar segments={overview.states} />
            <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-muted">
              {overview.states.map((s) => (
                <li key={s.key} className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
                  <span className="tabular-nums text-ink">{s.value}</span> {s.label}
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl border border-line bg-white p-5">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-[15px] font-semibold text-ink">Flag-uri găsite în clipuri</h2>
              {flag ? (
                <button onClick={() => setParams({ flag: null })} className="text-xs font-medium text-cobalt hover:underline">
                  Arată toți
                </button>
              ) : (
                <span className="text-xs text-muted">conturi per flag; click filtrează</span>
              )}
            </div>
            <ul className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5">
              {overview.flags.map((f) => {
                const on = flag === f.key;
                return (
                  <li key={f.key}>
                    <button
                      disabled={!f.n}
                      onClick={() => setParams({ flag: on ? null : f.key, stare: "all" })}
                      className={`flex w-full items-center gap-2 rounded-md px-1 py-0.5 text-left text-xs disabled:cursor-default ${on ? "bg-canvas" : "hover:bg-canvas"}`}
                    >
                      <span className={`w-20 shrink-0 ${f.n ? "font-medium text-ink" : "text-slate-400"}`}>{FLAG_META[f.key].short}</span>
                      <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-canvas">
                        <span className="block h-full rounded-full transition-all" style={{ width: `${(f.n / maxFlag) * 100}%`, background: FLAG_META[f.key].color }} />
                      </span>
                      <span className={`w-4 text-right tabular-nums ${f.n ? "text-ink" : "text-slate-300"}`}>{f.n}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <Link href="/monitoring" className="group rounded-2xl border border-line bg-white p-5 hover:border-slate-300">
            <h2 className="text-[15px] font-semibold text-ink">Alerte necitite</h2>
            <p className={`mt-1 font-display text-4xl font-semibold tabular-nums ${overview.alerts.mare ? "text-rose-600" : "text-ink"}`}>{overview.alerts.total}</p>
            <div className="mt-2 space-y-1 text-xs text-muted">
              <p className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-rose-500" /> {overview.alerts.mare} severitate mare
              </p>
              <p className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-amber-400" /> {overview.alerts.medie} medie
              </p>
            </div>
            <p className="mt-3 text-xs font-medium text-cobalt group-hover:underline">Vezi monitorizarea</p>
          </Link>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={q}
          onChange={(e) => setParams({ q: e.target.value || null })}
          placeholder="Caută @handle sau nume"
          className="w-60 rounded-full border border-line bg-white px-4 py-2 text-sm outline-none focus:border-cobalt focus:ring-2 focus:ring-cobalt/20"
        />
        <div className="flex rounded-full border border-line bg-white p-1">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setParams({ stare: f.key === "tracked" ? null : f.key })}
              className={`rounded-full px-3 py-1 text-sm ${status === f.key ? "bg-ink text-white" : "text-muted hover:text-ink"}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <button
          onClick={() => setParams({ roster: roster ? null : "da" })}
          aria-pressed={!!roster}
          className={`rounded-full border px-3 py-1.5 text-sm ${roster ? "border-cobalt bg-cobalt/10 text-cobalt" : "border-line bg-white text-muted hover:text-ink"}`}
        >
          ★ Roster
        </button>
        <select value={platform} onChange={(e) => setParams({ platforma: e.target.value || null })} className="rounded-full border border-line bg-white px-3 py-1.5 text-sm text-muted" aria-label="Platformă">
          <option value="">Toate platformele</option>
          {Object.entries(PLATFORM_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select
          value={sort}
          onChange={(e) => setParams({ sort: e.target.value === "alerts" ? null : e.target.value, dir: e.target.value === "handle" ? "asc" : null })}
          className="rounded-full border border-line bg-white px-3 py-1.5 text-sm text-muted"
          aria-label="Ordonează"
        >
          {SORTS.map((s) => (
            <option key={s.key} value={s.key}>
              Ordonat după {s.label}
            </option>
          ))}
        </select>
        {flag && FLAG_META[flag] && (
          <span className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm text-white" style={{ background: FLAG_META[flag].color }}>
            {FLAG_META[flag].short}
            <button onClick={() => setParams({ flag: null })} aria-label="Scoate filtrul">
              ✕
            </button>
          </span>
        )}
        <div className="ml-auto flex rounded-full border border-line bg-white p-1 text-sm">
          {(["carduri", "tabel"] as const).map((v) => (
            <button key={v} onClick={() => setParams({ vedere: v === "carduri" ? null : v })} className={`rounded-full px-3 py-1 capitalize ${view === v ? "bg-ink text-white" : "text-muted hover:text-ink"}`}>
              {v}
            </button>
          ))}
        </div>
      </div>

      <ErrorBox error={error} />
      {fetching && !data && <Loading />}

      {data &&
        (rows.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-white/60 p-10 text-center">
            <p className="text-sm text-muted">Niciun cont pentru filtrele alese.</p>
            <Button variant="secondary" className="mt-3" onClick={() => setAdding(true)}>
              Adaugă un influencer
            </Button>
          </div>
        ) : view === "carduri" ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-4">
            {rows.map((r) => (
              <InfluencerCard key={r.id} r={r} />
            ))}
          </div>
        ) : (
          <Table rows={rows} />
        ))}

      <Drawer open={adding} onClose={() => setAdding(false)} title="Adaugă influencer">
        <AddInfluencerForm
          onAdded={() => {
            refetch({ requestPolicy: "network-only" });
            setAdding(false);
          }}
        />
      </Drawer>
    </div>
  );
}

function InfluencerCard({ r }: { r: Row }) {
  const st = accountStatus(r);
  const flags = foundFlags(r.backgroundCheck);
  const series = viewsSeries(r);
  const severe = r.alerts.some((a) => a.severity === "MARE");
  const briefHits = r.backgroundCheck.items.filter((i) => i.source === "brief" && i.search?.matches.length).length;
  const external = st.key === "external";
  const found = [...(flags?.keys() ?? [])].filter((k) => FLAG_META[k]);

  return (
    <Link
      href={`/influencer/${r.id}`}
      className={`relative flex flex-col rounded-2xl border p-4 transition hover:-translate-y-0.5 hover:shadow-lg hover:shadow-ink/5 ${external ? "border-dashed border-line bg-white/60" : "border-line bg-white"}`}
    >
      {r.alerts.length > 0 && (
        <span
          className={`absolute top-3 right-3 flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-semibold text-white ${severe ? "bg-rose-500" : "bg-amber-400"}`}
          title={`${r.alerts.length} alerte necitite`}
        >
          {r.alerts.length}
        </span>
      )}
      <div className="flex items-center gap-3 pr-6">
        <Avatar handle={r.handle} name={r.displayName} size={48} state={st.key as AvatarState} roster={r.inRoster} />
        <div className="min-w-0">
          <p className="truncate font-display text-[17px] font-semibold text-ink">@{r.handle}</p>
          <p className="truncate text-xs text-muted">
            {r.displayName ? `${r.displayName}, ` : ""}
            {PLATFORM_LABEL[r.platform]}
          </p>
        </div>
      </div>

      {st.key === "analyzed" ? (
        <>
          <div className="mt-4 flex items-end justify-between gap-2">
            <div>
              <p className="font-display text-2xl font-semibold tabular-nums text-ink">{fmtCount(r.followers)}</p>
              <p className="text-[11px] text-muted">followeri</p>
            </div>
            <div className="text-right">
              <Sparkline values={series} width={110} height={34} />
              <p className="text-[11px] text-muted">{fmtCount(r.metrics?.medianViews)} views mediane</p>
            </div>
          </div>
          <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3">
            <FlagDots found={flags} />
            <span className="flex gap-2 text-[11px] tabular-nums text-muted">
              <span title="engagement rate">ER {fmtPct(r.metrics?.engagementRate)}</span>
              {(r.metrics?.anomalyScore ?? 0) >= 0.4 && <span className="font-semibold text-amber-600">anomalii</span>}
            </span>
          </div>
          {found.length || briefHits ? (
            <p className="mt-2 truncate text-xs">
              {found.map((k) => (
                <span key={k} className="mr-2" style={{ color: FLAG_META[k].color }}>
                  ● <span className="text-ink">{FLAG_META[k].short}</span>
                </span>
              ))}
              {briefHits > 0 && (
                <span className="text-cobalt">
                  ● <span className="text-ink">{briefHits} din brief</span>
                </span>
              )}
            </p>
          ) : (
            <p className="mt-2 text-xs text-emerald-600">Nimic găsit la verificare</p>
          )}
        </>
      ) : external ? (
        <p className="mt-4 text-xs text-muted">Apare doar în relațiile altor conturi. Deschide-l ca să-l urmărești.</p>
      ) : (
        <div className="mt-4">
          <div className="flex items-baseline justify-between text-xs">
            <span className="font-medium text-sky-700">{st.label}</span>
            <span className="text-muted">adăugat {fmtAgo(r.addedAt)}</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sky-100">
            <div className="h-full rounded-full bg-sky-500" style={{ width: `${r.videoCount ? Math.max(6, (r.processedCount / r.videoCount) * 100) : 6}%` }} />
          </div>
          <div className="mt-3 flex items-center justify-between">
            <FlagDots found={null} pending />
            <span className="text-[11px] text-muted">verificare în așteptare</span>
          </div>
        </div>
      )}
    </Link>
  );
}

/** Vederea tabel: toate cifrele, pentru comparații rapide. */
function Table({ rows }: { rows: Row[] }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-line bg-white">
      <table className="w-full text-sm">
        <thead className="border-b border-line text-xs text-muted">
          <tr className="text-right">
            <th className="px-4 py-2.5 text-left font-medium">Influencer</th>
            <th className="px-3 py-2.5 font-medium">Followeri</th>
            <th className="px-3 py-2.5 font-medium">Views</th>
            <th className="px-3 py-2.5 font-medium">Mediană</th>
            <th className="px-3 py-2.5 font-medium">ER</th>
            <th className="px-3 py-2.5 font-medium" title="Anomalii de engagement, 0–1. Un semnal de verificat, nu o acuzație.">
              Anomalii
            </th>
            <th className="px-3 py-2.5 font-medium" title="Clipuri procesate din cele descărcate">
              Clipuri
            </th>
            <th className="px-3 py-2.5 text-left font-medium">Verificare</th>
            <th className="px-3 py-2.5 font-medium">Alerte</th>
            <th className="px-4 py-2.5 font-medium">Actualizat</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => {
            const st = accountStatus(r);
            const severe = r.alerts.some((a) => a.severity === "MARE");
            return (
              <tr key={r.id} className="hover:bg-canvas/60">
                <td className="px-4 py-2">
                  <Link href={`/influencer/${r.id}`} className="flex items-center gap-2.5">
                    <Avatar handle={r.handle} name={r.displayName} size={30} state={st.key as AvatarState} roster={r.inRoster} />
                    <span>
                      <span className="block font-medium text-ink hover:underline">@{r.handle}</span>
                      <span className="block text-[11px] text-muted">{st.key === "analyzed" ? PLATFORM_LABEL[r.platform] : st.label}</span>
                    </span>
                  </Link>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtCount(r.followers)}</td>
                <td className="px-3 py-2 text-right">
                  <Sparkline values={viewsSeries(r)} width={70} height={20} className="ml-auto" />
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtCount(r.metrics?.medianViews)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtPct(r.metrics?.engagementRate)}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${(r.metrics?.anomalyScore ?? 0) >= 0.4 ? "font-semibold text-amber-600" : ""}`}>{fmtScore(r.metrics?.anomalyScore)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.tracked ? `${r.processedCount}/${r.videoCount}` : "–"}</td>
                <td className="px-3 py-2">
                  {r.tracked ? <FlagDots found={foundFlags(r.backgroundCheck)} pending={r.backgroundCheck.status === "PENDING"} /> : <span className="text-slate-300">–</span>}
                </td>
                <td className="px-3 py-2 text-right">
                  {r.alerts.length > 0 ? (
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold text-white ${severe ? "bg-rose-500" : "bg-amber-400"}`}>{r.alerts.length}</span>
                  ) : (
                    <span className="text-slate-300">0</span>
                  )}
                </td>
                <td className="whitespace-nowrap px-4 py-2 text-right text-xs text-muted">{fmtAgo(lastUpdate(r))}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
