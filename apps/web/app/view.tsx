"use client";

// Pagina principală: influencerii ca galerie de poze. Filtrul după ce s-a găsit în clipuri stă la vedere,
// restul filtrelor sunt după butonul „Filtre”. Tabelul cu toate cifrele e la un click.

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useQuery } from "urql";
import { InfluencersPageDocument } from "@/gql/graphql";
import { useRefetchOnActivity } from "@/components/activity/ActivityContext";
import { CreatorTable } from "@/components/home/CreatorTable";
import { Choice, FilterPanel } from "@/components/home/FilterPanel";
import { Gallery, GallerySkeleton } from "@/components/home/Gallery";
import { PROMO, SIGNAL_KEYS, count, findSignal, plain, signalLabel, signalsOf, type Row, type Signals } from "@/components/home/signals";
import { SORTS, SORT_VALUE, type SortKey } from "@/components/home/sort";
import { ErrorBox } from "@/components/ui";
import { PLATFORM_LABEL, accountStatus } from "@/lib/format";

const STATES = [
  { key: "tracked", label: "Urmăriți" },
  { key: "analyzed", label: "Analizați" },
  { key: "pending", label: "În coadă sau în lucru" },
  { key: "external", label: "Externi, apar doar la alții" },
  { key: "all", label: "Toți" },
] as const;

const VIEWS = ["galerie", "tabel"] as const;
type View = (typeof VIEWS)[number];

const inState = (r: Row, state: string) => {
  const s = accountStatus(r).key;
  if (state === "tracked") return r.tracked;
  if (state === "pending") return s === "queued" || s === "processing";
  return state === "all" || s === state;
};

const accounts = (n: number) => count(n, "cont", "conturi");

const FRAME = "mx-auto max-w-[1440px] px-4 pt-5 pb-12 md:px-6 md:pt-7";

export default function Page() {
  return (
    <Suspense
      fallback={
        <div className={FRAME}>
          <h1 className="mb-6 text-2xl font-semibold text-ink">Influenceri</h1>
          <GallerySkeleton />
        </div>
      }
    >
      <InfluencersPage />
    </Suspense>
  );
}

function InfluencersPage() {
  const sp = useSearchParams();
  const q = sp.get("q") ?? "";
  const state = sp.get("stare") ?? "tracked";
  const roster = sp.get("roster") === "da";
  const platform = sp.get("platforma") ?? "";
  const flag = SIGNAL_KEYS.find((k) => k === sp.get("flag")) ?? "";
  const view: View = sp.get("vedere") === "tabel" ? "tabel" : "galerie";
  const sort = SORTS.find((s) => s.key === sp.get("sort"))?.key ?? "alerts";
  const dir = sp.get("dir") === "asc" ? 1 : -1;

  // replaceState, nu router.replace: filtrarea e locală, deci adresa se schimbă fără drum la server
  const setParams = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(patch)) v ? p.set(k, v) : p.delete(k);
    window.history.replaceState(null, "", p.size ? `/?${p}` : "/");
  };
  // câmpul are starea lui, ca tastarea rapidă să nu aștepte adresa
  const [text, setText] = useState(q);
  useEffect(() => setText(q), [q]);

  const [{ data, fetching, error }, refetch] = useQuery({ query: InfluencersPageDocument });
  useRefetchOnActivity(refetch);

  const all = useMemo(() => (data?.influencers ?? []).map((r) => ({ r, s: signalsOf(r) })), [data]);

  /** Conturile care trec de toate filtrele în afară de semnal; din ele ies și numerele de lângă fiecare semnal. */
  const pool = useMemo(() => {
    const needle = plain(q.trim().replace(/^@/, ""));
    return all.filter(
      ({ r }) => inState(r, state) && (!roster || r.inRoster) && (!platform || r.platform === platform) && (!needle || plain(r.handle).includes(needle) || plain(r.displayName ?? "").includes(needle)),
    );
  }, [all, q, state, roster, platform]);

  const signalCounts = useMemo(
    () =>
      SIGNAL_KEYS.map((key) => ({ key, n: pool.filter(({ s }) => findSignal(s, key)).length }))
        .filter((x) => x.n || x.key === flag)
        .sort((a, b) => Number(a.key === PROMO) - Number(b.key === PROMO) || b.n - a.n),
    [pool, flag],
  );

  const rows = useMemo(
    () =>
      pool
        .filter(({ s }) => !flag || findSignal(s, flag))
        .map((x) => ({ ...x, v: SORT_VALUE[sort](x.r) }))
        .sort((a, b) => {
          const c = typeof a.v === "string" ? a.v.localeCompare(b.v as string, "ro") : a.v - (b.v as number);
          return c * dir || (b.r.followers ?? 0) - (a.r.followers ?? 0) || a.r.handle.localeCompare(b.r.handle);
        }),
    [pool, flag, sort, dir],
  );

  const setSort = (key: string) => setParams({ sort: key === "alerts" ? null : key, dir: key === "handle" ? "asc" : null });
  // în tabel, încă un click pe același cap de coloană întoarce ordinea
  const onHeader = (key: SortKey) => (key === sort ? setParams({ dir: dir === 1 ? null : "asc" }) : setSort(key));
  const setView = (v: View) => setParams({ vedere: v === "tabel" ? v : null });

  const alerts = all.flatMap(({ r }) => r.alerts);
  const read = rows.reduce((n, { r }) => n + r.processedCount, 0);
  const active = Number(state !== "tracked") + Number(roster) + Number(!!platform);
  const platforms = Object.entries(PLATFORM_LABEL)
    .map(([key, label]) => ({ key, label, n: all.filter(({ r }) => r.platform === key).length }))
    .filter((p) => p.n || p.key === platform);

  const sortOptions = SORTS.map((s) => (
    <option key={s.key} value={s.key}>
      {s.label}
    </option>
  ));

  return (
    <div className={FRAME}>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <header className="flex flex-wrap items-baseline justify-between gap-x-4 lg:block">
          <h1 className="text-2xl font-semibold text-ink">Influenceri</h1>
          <p className="text-sm text-muted tabular-nums">
            {data ? `${accounts(rows.length)}, ${count(read, "clip citit", "clipuri citite")}` : error ? "Datele nu au putut fi încărcate" : "Se încarcă conturile"}
            {alerts.length > 0 && (
              <>
                ,{" "}
                <Link href="/monitoring" className={`font-medium underline-offset-2 hover:underline ${alerts.some((a) => a.severity === "MARE") ? "text-flag" : "text-check"}`}>
                  {count(alerts.length, "alertă necitită", "alerte necitite")}
                </Link>
              </>
            )}
          </p>
        </header>

        <div className="flex items-center gap-2">
          <input
            type="search"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setParams({ q: e.target.value || null });
            }}
            placeholder="Filtrează după nume"
            aria-label="Filtrează după nume sau @cont"
            className="h-11 min-w-0 flex-1 rounded-full bg-wash px-4 text-base text-ink placeholder:text-muted md:h-10 md:text-sm lg:w-56 lg:flex-none"
          />
          <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Ordonează" className="hidden h-10 rounded-full border-r-12 border-transparent bg-wash pl-4 text-sm text-ink md:block">
            {sortOptions}
          </select>
          <FilterPanel active={active} onReset={() => setParams({ stare: null, roster: null, platforma: null })} resultLabel={`Arată ${accounts(rows.length)}`}>
            <div className="space-y-5 md:hidden">
              <div className="grid grid-cols-2 gap-1 rounded-full bg-wash p-1">
                {VIEWS.map((v) => (
                  <button key={v} aria-pressed={view === v} onClick={() => setView(v)} className={`h-11 rounded-full text-sm font-medium ${view === v ? "bg-white text-ink" : "text-muted"}`}>
                    {v === "galerie" ? "Galerie" : "Listă cu cifre"}
                  </button>
                ))}
              </div>
              <label className="block">
                <span className="mb-2 block text-sm font-semibold text-ink">Ordine</span>
                <select value={sort} onChange={(e) => setSort(e.target.value)} className="h-12 w-full rounded-xl border-r-12 border-transparent bg-wash pl-3 text-base text-ink">
                  {sortOptions}
                </select>
              </label>
            </div>
            <Choice label="Conturi" value={state} options={STATES.map((s) => ({ ...s, n: all.filter(({ r }) => inState(r, s.key)).length }))} onChange={(k) => setParams({ stare: k === "tracked" ? null : k })} />
            {platforms.length > 1 && <Choice label="Platformă" value={platform} options={[{ key: "", label: "Toate" }, ...platforms]} onChange={(k) => setParams({ platforma: k || null })} />}
            <label className="flex min-h-11 cursor-pointer items-center gap-3 border-t border-line pt-3 text-sm text-ink">
              <input type="checkbox" checked={roster} onChange={(e) => setParams({ roster: e.target.checked ? "da" : null })} className="h-4.5 w-4.5 accent-ink" />
              <span className="flex-1">Doar cei din roster</span>
              <span className="text-muted tabular-nums">{all.filter(({ r }) => r.inRoster).length}</span>
            </label>
          </FilterPanel>
          <div className="ml-2 hidden gap-4 text-sm font-medium md:flex">
            {VIEWS.map((v) => (
              <button key={v} aria-pressed={view === v} onClick={() => setView(v)} className={`h-10 ${view === v ? "text-ink underline decoration-2 underline-offset-8" : "text-muted hover:text-ink"}`}>
                {v === "galerie" ? "Galerie" : "Tabel"}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* rândul gol ține locul filtrului, ca pozele să nu sară când vin datele */}
      {!data && <div className="mt-2 h-11 border-b border-line md:mt-4" />}
      {data && <SignalStrip items={signalCounts} total={pool.length} value={flag} onChange={(k) => setParams({ flag: k || null })} />}

      <div className="mt-5 md:mt-6">
        {error && (
          <div className="mb-6 space-y-3">
            <ErrorBox error={error} />
            <button onClick={() => refetch({ requestPolicy: "network-only" })} className="h-11 rounded-full bg-wash px-4 text-sm font-medium text-ink hover:bg-line md:h-10">
              Încearcă din nou
            </button>
          </div>
        )}
        {fetching && !data && <GallerySkeleton />}
        {data && rows.length === 0 && (
          <div className="py-16 text-center">
            <p className="text-base font-medium text-ink">{q ? `Niciun cont găsit pentru „${q}”.` : "Niciun cont pentru filtrele alese."}</p>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-x-6 text-sm font-medium text-cobalt">
              <button onClick={() => setParams({ q: null, flag: null, stare: null, roster: null, platforma: null })} className="h-11 hover:underline">
                Arată toate conturile
              </button>
              {q && (
                <Link href="/influencer/nou" className="flex h-11 items-center hover:underline">
                  Adaugă un cont nou
                </Link>
              )}
            </div>
          </div>
        )}
        {rows.length > 0 && <Results rows={rows} flag={flag} view={view} sort={sort} dir={dir} onSort={onHeader} />}
      </div>
    </div>
  );
}

/** Semnalele ca filtru: câte conturi au cel puțin o potrivire din fiecare fel. Pe telefon rândul se trage cu degetul. */
function SignalStrip({ items, total, value, onChange }: { items: { key: string; n: number }[]; total: number; value: string; onChange: (key: string) => void }) {
  return (
    <div role="group" aria-label="Filtrează după ce s-a găsit în clipuri" className="-mx-4 mt-2 flex gap-5 overflow-x-auto border-b border-line px-4 [scrollbar-width:none] md:mx-0 md:mt-4 md:px-0">
      {[{ key: "", n: total }, ...items].map((x) => {
        const on = value === x.key;
        return (
          <button
            key={x.key}
            aria-pressed={on}
            onClick={() => onChange(on ? "" : x.key)}
            className={`h-11 shrink-0 border-b-2 text-sm whitespace-nowrap ${on ? "border-ink font-medium text-ink" : "border-transparent text-muted hover:text-ink"}`}
          >
            {x.key ? signalLabel(x.key) : "Toate"} <span className="tabular-nums">{x.n}</span>
          </button>
        );
      })}
    </div>
  );
}

interface ResultsProps {
  rows: { r: Row; s: Signals | null }[];
  flag: string;
  view: View;
  sort: SortKey;
  dir: 1 | -1;
  onSort: (k: SortKey) => void;
}

/** Cu un semnal ales, conturile cu dovadă vin separat de cele cu o simplă potrivire de cuvinte. */
function Results({ rows, flag, view, sort, dir, onSort }: ResultsProps) {
  const list = (xs: ResultsProps["rows"], eager?: number) => {
    const rs = xs.map((x) => x.r);
    return view === "tabel" ? <CreatorTable rows={rs} flag={flag} sort={sort} dir={dir} onSort={onSort} /> : <Gallery rows={rs} flag={flag} eager={eager} />;
  };
  if (!flag) return list(rows);
  const solid = rows.filter((x) => findSignal(x.s, flag)!.clips > 0);
  const check = rows.filter((x) => findSignal(x.s, flag)!.clips === 0);
  return (
    <div className="space-y-10">
      {solid.length > 0 && (
        <section>
          <GroupTitle title={flag === PROMO ? "Promovare citată sau marcată" : "Confirmat sau citat din clip"} n={solid.length} />
          {list(solid)}
        </section>
      )}
      {check.length > 0 && (
        <section>
          <GroupTitle title="De verificat" n={check.length} note="Doar cuvinte găsite automat în transcriere. Pot însemna și altceva." />
          {list(check, solid.length ? 0 : 12)}
        </section>
      )}
    </div>
  );
}

const GroupTitle = ({ title, n, note }: { title: string; n: number; note?: string }) => (
  <div className="mb-4">
    <h2 className="text-lg font-semibold text-ink">
      {title} <span className="font-normal text-muted tabular-nums">{n}</span>
    </h2>
    {note && <p className="text-sm text-muted">{note}</p>}
  </div>
);
