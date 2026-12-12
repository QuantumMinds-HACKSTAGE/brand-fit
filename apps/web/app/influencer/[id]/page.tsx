"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "urql";
import {
  AddInfluencerDocument,
  InfluencerPageDocument,
  ProcessVideoDocument,
  RefreshInfluencerDocument,
  type InfluencerPageQuery,
  type ProcessVideoMutation,
} from "@/gql/graphql";
import { useActivity, useRefetchOnActivity } from "@/components/activity/ActivityContext";
import { ScoreExplanation } from "@/components/campaigns/ScoreExplanation";
import { ClipSearch } from "@/components/dossier/ClipSearch";
import { DossierView } from "@/components/dossier/DossierView";
import { BackgroundCheckCard } from "@/components/influencers/BackgroundCheckCard";
import { ClipStrip } from "@/components/influencers/ClipStrip";
import { Avatar, Ring, Sparkline, type AvatarState } from "@/components/visual";
import { Button, Card, ErrorBox, EvidenceBadge, Hint, Loading, Pill, ScoreBar, SeverityBadge, LiveScore, useCriteriaNames } from "@/components/ui";
import { DATA_MODE } from "@/lib/urql";
import { ALERT_TYPE_LABEL, INTERACTION_LABEL, PLATFORM_LABEL, accountStatus, fmtAgo, fmtCount, fmtDate, fmtPct, fmtScore } from "@/lib/format";

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <InfluencerPage />
    </Suspense>
  );
}

type Inf = NonNullable<InfluencerPageQuery["influencer"]>;

function handlesOf(inf: Inf | null | undefined) {
  const m = new Map<string, string>();
  if (!inf) return m;
  m.set(inf.id, inf.handle);
  for (const n of inf.neighbors) {
    m.set(n.source.id, n.source.handle);
    m.set(n.target.id, n.target.handle);
  }
  return m;
}

function InfluencerPage() {
  const { id } = useParams<{ id: string }>();
  const sp = useSearchParams();
  const router = useRouter();
  const alertId = sp.get("alert");

  const [{ data, fetching, error }, refetch] = useQuery({
    query: InfluencerPageDocument,
    variables: { id, campaignId: sp.get("campaign") ?? "", hasCampaign: !!sp.get("campaign") },
  });
  useRefetchOnActivity(refetch);

  // fără campanie în URL: prima campanie activă, ca scorul să fie vizibil
  const campaigns = data?.campaigns ?? [];
  const campaignId = sp.get("campaign") ?? campaigns[0]?.id ?? null;
  useEffect(() => {
    if (sp.get("campaign") || !campaignId) return;
    const p = new URLSearchParams(sp.toString());
    p.set("campaign", campaignId);
    router.replace(`/influencer/${id}?${p}`);
  }, [sp, campaignId, id, router]);

  const inf = data?.influencer;
  const alert = inf?.alerts.find((a) => a.id === alertId);
  const highlight = useMemo(() => {
    const ids = (alert?.details as { criterion_ids?: string[] } | undefined)?.criterion_ids;
    return new Set(ids ?? []);
  }, [alert]);
  const customId = (alert?.details as { custom_criterion_id?: number | string } | undefined)?.custom_criterion_id;
  const videoUrls = useMemo(() => new Map((inf?.videos ?? []).map((v) => [v.id, v.url])), [inf]);
  const handles = useMemo(() => handlesOf(inf), [inf]);

  if (fetching && !data) return <Loading />;
  if (error) return <div className="p-6"><ErrorBox error={error} /></div>;
  if (!inf) return <p className="p-6 text-slate-500">Influencerul nu există.</p>;

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-6">
      <Header inf={inf} campaignId={campaignId} campaigns={campaigns} onCampaign={(c) => {
        const p = new URLSearchParams(sp.toString());
        p.set("campaign", c);
        router.replace(`/influencer/${id}?${p}`);
      }} />

      {alert && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm">
          <SeverityBadge severity={alert.severity} />
          <span className="font-medium text-slate-900">{alert.title}</span>
          <span className="text-slate-500">{fmtAgo(alert.createdAt)}</span>
          {alert.videos.map((v, i) => (
            <a key={v.id} href={v.url} target="_blank" rel="noreferrer" className="text-sky-700 hover:underline">
              clip {i + 1} ↗
            </a>
          ))}
        </div>
      )}

      {!inf.isAnalyzed ? (
        inf.tracked ? (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
            <div className="min-w-0 space-y-5">
              <Pipeline inf={inf} />
              <BackgroundCheckCard influencerId={inf.id} />
              <ClipSearch influencerId={inf.id} handle={inf.handle} highlightCriterionId={customId != null ? String(customId) : null} />
            </div>
            <div className="space-y-5">
              <Neighbors inf={inf} />
            </div>
          </div>
        ) : (
          <ExternalAccount inf={inf} onTracked={() => refetch({ requestPolicy: "network-only" })} />
        )
      ) : (
        <>
          <ClipStrip influencerId={inf.id} videos={inf.videos} />
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="min-w-0 space-y-5">
              <BackgroundCheckCard influencerId={inf.id} />
              <DossierView profile={inf.profile} entries={inf.dossier} highlight={highlight} />
              <ClipSearch influencerId={inf.id} handle={inf.handle} highlightCriterionId={customId != null ? String(customId) : null} />
            </div>
            <div className="space-y-5">
              {campaignId && inf.score && (
                <ScoreCard
                  campaignId={campaignId}
                  campaignName={campaigns.find((c) => c.id === campaignId)?.name}
                  inf={inf}
                  handles={handles}
                  videoUrls={videoUrls}
                />
              )}
              <Neighbors inf={inf} />
              <Alerts inf={inf} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Header({ inf, campaignId, campaigns, onCampaign }: { inf: Inf; campaignId: string | null; campaigns: { id: string; name: string }[]; onCampaign: (id: string) => void }) {
  const { run } = useActivity();
  const [refreshing, refresh] = useMutation(RefreshInfluencerDocument);
  const [processing, processVideo] = useMutation(ProcessVideoDocument);
  const pending = inf.videos.filter((v) => !v.processed).sort((a, b) => a.postedAt.localeCompare(b.postedAt));
  const busy = run?.status === "RUNNING";

  return (
    <div className="space-y-3">
      <Link href="/" className="text-sm text-muted hover:text-ink">← Influenceri</Link>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar handle={inf.handle} name={inf.displayName} size={84} state={accountStatus(inf).key as AvatarState} roster={inf.inRoster} />
          <div>
            <h1 className="text-4xl font-semibold tracking-tight text-ink">@{inf.handle}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
              {inf.displayName && <span className="text-ink">{inf.displayName}</span>}
              <span>{PLATFORM_LABEL[inf.platform]}</span>
              <Pill tone={accountStatus(inf).tone}>{accountStatus(inf).label}</Pill>
              {inf.inRoster && <Pill tone="sky">★ roster</Pill>}
              {inf.tracked && <span title={`urmărit din ${fmtDate(inf.addedAt)}`}>{inf.processedCount}/{inf.videoCount} clipuri procesate</span>}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {campaigns.length > 0 && inf.isAnalyzed && (
            <select
              aria-label="Campania pentru scor"
              title="Campania pentru care se afișează scorul"
              value={campaignId ?? ""}
              onChange={(e) => onCampaign(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
            >
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          {inf.isAnalyzed && (
            <>
              {pending.length > 0 && (
                <Button variant="secondary" loading={processing.fetching} onClick={() => processVideo({ id: pending[0].id })}>
                  Procesează clip nou ({pending.length})
                </Button>
              )}
              <Button loading={refreshing.fetching} disabled={busy} onClick={() => refresh({ id: inf.id })} title="Verifică acum contul: clipuri noi, dosar, graf, scoruri">
                {busy ? "Monitorizare în curs…" : "Actualizează"}
              </Button>
            </>
          )}
        </div>
      </div>
      {inf.isAnalyzed && <StatStrip inf={inf} />}
      <ErrorBox error={refreshing.error ?? processing.error} />
      {processing.data && <ProcessDiff result={processing.data.processVideo} handles={handlesOf(inf)} campaigns={campaigns} />}
    </div>
  );
}

/** Ce a schimbat procesarea unui clip: dosarul, interacțiunile, muchiile, scorurile (plan-graf, pasul 5). */
function ProcessDiff({
  result,
  handles,
  campaigns,
}: {
  result: ProcessVideoMutation["processVideo"];
  handles: Map<string, string>;
  campaigns: { id: string; name: string }[];
}) {
  const name = useCriteriaNames();
  const h = (id: string | number) => `@${handles.get(String(id)) ?? id}`;
  const camp = (id: string) => campaigns.find((c) => c.id === id)?.name ?? `campania ${id}`;
  const dossier = result.dossierChanges as { criterion_id: string; action: string; item: string; quote: string; evidence_type?: string }[];
  const edges = result.edgeChanges as { source: number; target: number; before: number; after: number }[];
  return (
    <Card title="Clip procesat: ce s-a schimbat" className="border-amber-200">
      <div className="grid gap-4 text-sm md:grid-cols-3">
        <div>
          <h4 className="mb-1 text-sm font-medium text-ink">Dosar</h4>
          <ul className="space-y-1">
            {dossier.map((d, i) => (
              <li key={i}>
                <Pill tone={d.action === "add" ? "emerald" : "sky"}>{d.action === "add" ? "nou" : "confirmat"}</Pill>{" "}
                <span className="font-medium">{name(d.criterion_id)}</span>: {d.item} <EvidenceBadge type={d.evidence_type?.toUpperCase()} />
                <p className="text-xs text-slate-500">{d.quote}</p>
              </li>
            ))}
            {!dossier.length && <li className="text-slate-400">Nicio schimbare.</li>}
          </ul>
        </div>
        <div>
          <h4 className="mb-1 text-sm font-medium text-ink">Graf</h4>
          <ul className="space-y-1">
            {result.newInteractions.map((x, i) => (
              <li key={i}>
                <span className="font-medium">{INTERACTION_LABEL[x.type]}</span> <span className="text-xs text-slate-500">{x.evidenceText}</span>
              </li>
            ))}
            {edges.map((e, i) => (
              <li key={`e${i}`} className="text-xs">
                muchia {h(e.source)} ↔ {h(e.target)}: <span className="font-mono">{e.before.toFixed(2)} → <span className="font-semibold">{e.after.toFixed(2)}</span></span>
              </li>
            ))}
            {!result.newInteractions.length && !edges.length && <li className="text-slate-400">Nicio relație nouă.</li>}
          </ul>
        </div>
        <div>
          <h4 className="mb-1 text-sm font-medium text-ink">Scoruri</h4>
          <ul className="space-y-1 text-xs">
            {result.scoreChanges.map((s, i) => (
              <li key={i}>
                {h(s.influencerId)}, {camp(s.campaignId)}:{" "}
                <span className="font-mono">
                  {s.before.toFixed(2)} →{" "}
                  <span className={s.after < s.before ? "font-semibold text-rose-700" : "font-semibold text-emerald-700"}>{s.after.toFixed(2)}</span>
                </span>
              </li>
            ))}
            {!result.scoreChanges.length && <li className="text-sm text-slate-400">Fără schimbări de scor.</li>}
          </ul>
        </div>
      </div>
    </Card>
  );
}

/** Cifrele contului, fiecare cu un mic grafic: audiența, view-urile, engagement-ul, ritmul și anomaliile. */
function StatStrip({ inf }: { inf: Inf }) {
  const m = inf.metrics;
  const series = [...inf.videos].sort((a, b) => a.postedAt.localeCompare(b.postedAt)).map((v) => Number((v.metrics as { views?: number } | null)?.views ?? 0));
  const growth = m?.growth ?? 0;
  const anomaly = m?.anomalyScore ?? 0;
  const tile = "rounded-2xl border border-line bg-white px-4 py-3";
  const big = "font-display text-2xl font-semibold tabular-nums text-ink";
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
      <div className={tile}>
        <p className="text-xs text-muted">Followeri</p>
        <p className={big}>{fmtCount(inf.followers)}</p>
      </div>
      <div className={`${tile} flex items-end justify-between gap-2`}>
        <div>
          <p className="text-xs text-muted">Views mediane</p>
          <p className={big}>{fmtCount(m?.medianViews)}</p>
        </div>
        <Sparkline values={series} width={80} height={36} />
      </div>
      <div className={tile}>
        <p className="text-xs text-muted">Engagement</p>
        <p className={big}>{fmtPct(m?.engagementRate)}</p>
      </div>
      <div className={tile}>
        <p className="text-xs text-muted">Ritm și creștere</p>
        <p className={big}>
          {m?.postsPerWeek?.toFixed(1) ?? "–"}
          <span className="ml-1 text-sm font-normal text-muted">clipuri/săpt.</span>
        </p>
        <p className={`text-xs font-medium ${growth >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
          {growth >= 0 ? "▲" : "▼"} {fmtPct(Math.abs(growth))} views față de clipurile dinainte
        </p>
      </div>
      <div className={tile} title="Anomalii de engagement, scor 0–1 față de set. Un semnal de verificat, nu o acuzație.">
        <p className="text-xs text-muted">Anomalii de engagement</p>
        <p className={`${big} ${anomaly >= 0.4 ? "!text-amber-600" : ""}`}>{fmtScore(m?.anomalyScore)}</p>
        <div className="relative mt-1 h-1.5 rounded-full bg-gradient-to-r from-emerald-200 via-amber-200 to-rose-300">
          <span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-ink" style={{ left: `${Math.min(1, anomaly) * 100}%` }} />
        </div>
      </div>
    </div>
  );
}

function ScoreCard({
  campaignId,
  campaignName,
  inf,
  handles,
  videoUrls,
}: {
  campaignId: string;
  campaignName?: string;
  inf: Inf;
  handles: Map<string, string>;
  videoUrls: Map<string, string>;
}) {
  const [why, setWhy] = useState(false);
  const s = inf.score!;
  return (
    <section className="rounded-2xl border border-line bg-white p-5">
      <div className="flex items-center gap-4">
        {s.score === 0 && s.risk >= 1 ? (
          <Ring value={1} size={84} stroke={8} color="#ef4444">
            <span className="text-sm text-rose-600">exclus</span>
          </Ring>
        ) : (
          <Ring value={s.score} size={84} stroke={8}>
            <span className="text-xl">
              <LiveScore campaignId={campaignId} influencerId={inf.id} score={s.score} />
            </span>
          </Ring>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted">Scor pentru</p>
          <p className="truncate font-display text-[17px] font-semibold text-ink">{campaignName ?? "campanie"}</p>
          <div className="mt-2 space-y-1 text-[11px] text-muted">
            {(
              [
                ["Fit", s.fit, "#10b981"],
                ["Risc", s.risk, "#ef4444"],
                ["Penalizare", s.penalty, "#f59e0b"],
              ] as const
            ).map(([k, v, c]) => (
              <div key={k} className="grid grid-cols-[4.5rem_1fr_2rem] items-center gap-2">
                <span>{k}</span>
                <ScoreBar value={v} color={c} />
                <span className="text-right tabular-nums text-ink">{fmtScore(v)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-3 flex items-center gap-4 text-sm">
        <button onClick={() => setWhy(!why)} className="font-medium text-cobalt hover:underline">
          {why ? "Ascunde explicația" : "De ce acest scor?"}
        </button>
        <Link href={`/campaigns/${campaignId}/graf`} className="text-muted hover:text-ink">
          Vezi în graf
        </Link>
      </div>
      {why && (
        <div className="mt-3 border-t border-line pt-3">
          <ScoreExplanation result={s} handles={handles} videoUrls={videoUrls} />
        </div>
      )}
    </section>
  );
}

function Neighbors({ inf }: { inf: Inf }) {
  const list = inf.neighbors.map((e) => ({ other: e.source.id === inf.id ? e.target : e.source, e }));
  return (
    <Card title={`Vecini în graf (${list.length})`}>
      <ul className="space-y-3">
        {list.map(({ other, e }) => {
          const breakdown = e.breakdown as Record<string, number>;
          const affinityOnly = e.weight < 0.1 && e.affinity > 0;
          return (
            <li key={other.id}>
              <div className="flex items-center gap-2.5 text-sm">
                <Avatar handle={other.handle} name={other.displayName} size={32} state={other.isAnalyzed ? "analyzed" : "external"} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <Link href={`/influencer/${other.id}`} className="truncate font-medium text-ink hover:underline">
                      @{other.handle}
                    </Link>
                    <span className="text-[11px] tabular-nums text-muted" title={affinityOnly ? "afinitate (sunet sau brand comun)" : "greutatea legăturii"}>
                      {fmtScore(affinityOnly ? e.affinity : e.weight)}
                    </span>
                  </div>
                  <ScoreBar value={affinityOnly ? e.affinity : e.weight} color={affinityOnly ? "#cbd5e1" : "#2e5bff"} className="mt-1" />
                </div>
              </div>
              <p className="mt-1 pl-[42px] text-[11px] text-muted">
                {Object.entries(breakdown)
                  .map(([k, n]) => `${n} × ${INTERACTION_LABEL[k.toUpperCase()]?.toLowerCase() ?? k}`)
                  .join(", ")}
              </p>
            </li>
          );
        })}
        {!list.length && <li className="text-sm text-slate-400">Nicio relație găsită în clipuri.</li>}
      </ul>
    </Card>
  );
}

function Alerts({ inf }: { inf: Inf }) {
  if (!inf.alerts.length) return null;
  return (
    <Card title="Alerte">
      <ul className="space-y-2">
        {inf.alerts.map((a) => (
          <li key={a.id} className={`text-sm ${a.readAt ? "opacity-70" : ""}`}>
            <div className="flex items-center gap-2">
              <SeverityBadge severity={a.severity} />
              <span className="text-xs text-slate-500">{ALERT_TYPE_LABEL[a.type] ?? a.type}</span>
              <span className="ml-auto text-[11px] text-slate-400">{fmtAgo(a.createdAt)}</span>
            </div>
            <p className="mt-0.5 text-slate-800">{a.title}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const STEPS = [
  { key: "added", label: "Adăugat", hint: "Contul e în lista conturilor urmărite." },
  { key: "download", label: "Descărcare", hint: "Clipurile și metadatele se descarcă (tools/download)." },
  { key: "transcribe", label: "Transcriere și cadre", hint: "Transcrierea audio și detecțiile vizuale (tools/transcribe, tools/detect)." },
  { key: "dossier", label: "Dosar și graf", hint: "Fiecare clip actualizează dosarul, relațiile și criteriile urmărite." },
];

/** Starea unui cont adăugat și încă neanalizat (02, „Adăugarea unui influencer”). */
function Pipeline({ inf }: { inf: Inf }) {
  const current = inf.videoCount === 0 ? 1 : inf.processedCount === 0 ? 2 : 3;
  return (
    <Card title="Analiza contului">
      <ol className="grid grid-cols-4 gap-2">
        {STEPS.map((s, i) => {
          const done = i < current;
          const now = i === current;
          return (
            <li key={s.key} title={s.hint} className={`rounded-lg border px-3 py-2 text-sm ${done ? "border-emerald-200 bg-emerald-50" : now ? "border-amber-300 bg-amber-50" : "border-slate-200 text-slate-400"}`}>
              <span className="block text-[11px] font-semibold">{done ? "gata" : now ? "în curs" : "urmează"}</span>
              <span className={done || now ? "text-slate-900" : ""}>{s.label}</span>
            </li>
          );
        })}
      </ol>
      <p className="mt-3 text-sm text-slate-600">
        {inf.videoCount === 0
          ? `Adăugat ${fmtAgo(inf.addedAt)}. Clipurile nu au fost descărcate încă.`
          : `${inf.videoCount} clipuri descărcate, ${inf.processedCount} procesate.`}{" "}
        Dosarul, profilul și scorurile pentru campanii apar după procesare. Criteriile urmărite de mai jos rulează automat pe clipurile procesate.
      </p>
      {DATA_MODE === "mocks" && (
        <p className="mt-2 rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
          În modul mock nu se descarcă nimic: contul rămâne în coadă, iar site-ul nu inventează conținut pentru un cont real.
        </p>
      )}
    </Card>
  );
}

/** Nod extern: apare doar în relațiile altora. Poate fi trecut în lista conturilor urmărite. */
function ExternalAccount({ inf, onTracked }: { inf: Inf; onTracked: () => void }) {
  const [state, add] = useMutation(AddInfluencerDocument);
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
      <Card title="Cont extern, neanalizat">
        <p className="text-sm text-slate-600">
          Apare doar în mențiunile sau colaborările altor influenceri. Nu are dosar, iar riscul lui este necunoscut, nu zero, așa că nu penalizează pe nimeni în graf.
        </p>
        <div className="mt-3 flex items-center gap-2">
          <Button
            loading={state.fetching}
            onClick={() => add({ input: { platform: inf.platform, handle: inf.handle, inRoster: false, questions: [] } }).then((r) => r.data && onTracked())}
          >
            Urmărește și analizează contul
          </Button>
          <span className="text-xs text-slate-500">Brief-ul de urmărire se poate adăuga după, din pagina contului.</span>
        </div>
        <div className="mt-2">
          <ErrorBox error={state.error} />
        </div>
      </Card>
      <Neighbors inf={inf} />
    </div>
  );
}
