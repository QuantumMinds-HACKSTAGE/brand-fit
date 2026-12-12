"use client";

// Secțiunile de detaliu ale paginii unui influencer: scorul pe campanie, vecinii din graf, alertele, starea analizei.

import Link from "next/link";
import { useState } from "react";
import { useMutation } from "urql";
import { AddInfluencerDocument, type InfluencerPageQuery, type ProcessVideoMutation } from "@/gql/graphql";
import { ScoreExplanation } from "@/components/campaigns/ScoreExplanation";
import { FoldSection, clipsCount, plural } from "@/components/dossier/parts";
import { Avatar, AvatarStack, Ring } from "@/components/visual";
import { Button, ErrorBox, EvidenceBadge, ScoreBar, SeverityBadge, LiveScore, VideoChips, useCriteriaNames } from "@/components/ui";
import { DATA_MODE } from "@/lib/urql";
import { ALERT_TYPE_LABEL, INTERACTION_LABEL, fmtAgo, fmtScore } from "@/lib/format";

export type Inf = NonNullable<InfluencerPageQuery["influencer"]>;

export function handlesOf(inf: Inf | null | undefined) {
  const m = new Map<string, string>();
  if (!inf) return m;
  m.set(inf.id, inf.handle);
  for (const n of inf.neighbors) {
    m.set(n.source.id, n.source.handle);
    m.set(n.target.id, n.target.handle);
  }
  return m;
}

/** Ce a schimbat procesarea unui clip: dosarul, interacțiunile, muchiile, scorurile (plan-graf, pasul 5). */
export function ProcessDiff({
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
    <section className="border-t border-line pt-4 text-left" aria-live="polite">
      <h3 className="text-base font-semibold text-ink">Clip procesat: ce s-a schimbat</h3>
      <div className="mt-3 grid gap-5 text-sm md:grid-cols-3">
        <div>
          <h4 className="mb-1 font-medium text-ink">Dosar</h4>
          <ul className="space-y-2">
            {dossier.map((d, i) => (
              <li key={i}>
                <span className="text-muted">{d.action === "add" ? "Nou:" : "Confirmat:"}</span> {name(d.criterion_id)}, {d.item}{" "}
                <EvidenceBadge type={d.evidence_type?.toUpperCase()} />
                <p className="text-muted">{d.quote}</p>
              </li>
            ))}
            {!dossier.length && <li className="text-muted">Nicio schimbare.</li>}
          </ul>
        </div>
        <div>
          <h4 className="mb-1 font-medium text-ink">Graf</h4>
          <ul className="space-y-2">
            {result.newInteractions.map((x, i) => (
              <li key={i}>
                {INTERACTION_LABEL[x.type]} <span className="text-muted">{x.evidenceText}</span>
              </li>
            ))}
            {edges.map((e, i) => (
              <li key={`e${i}`}>
                {h(e.source)} și {h(e.target)}:{" "}
                <span className="tabular-nums">
                  {e.before.toFixed(2)} → <span className="font-semibold">{e.after.toFixed(2)}</span>
                </span>
              </li>
            ))}
            {!result.newInteractions.length && !edges.length && <li className="text-muted">Nicio relație nouă.</li>}
          </ul>
        </div>
        <div>
          <h4 className="mb-1 font-medium text-ink">Scoruri</h4>
          <ul className="space-y-2">
            {result.scoreChanges.map((s, i) => (
              <li key={i}>
                {h(s.influencerId)}, {camp(s.campaignId)}:{" "}
                <span className="tabular-nums">
                  {s.before.toFixed(2)} → <span className={`font-semibold ${s.after < s.before ? "" : "text-good"}`}>{s.after.toFixed(2)}</span>
                </span>
              </li>
            ))}
            {!result.scoreChanges.length && <li className="text-muted">Fără schimbări de scor.</li>}
          </ul>
        </div>
      </div>
    </section>
  );
}

export function ScoreCard({
  campaignId,
  campaigns,
  onCampaign,
  inf,
  handles,
  videoUrls,
}: {
  campaignId: string;
  campaigns: { id: string; name: string }[];
  onCampaign: (id: string) => void;
  inf: Inf;
  handles: Map<string, string>;
  videoUrls: Map<string, string>;
}) {
  const [why, setWhy] = useState(false);
  const s = inf.score!;
  const excluded = s.score === 0 && s.risk >= 1;
  const current = campaigns.find((c) => c.id === campaignId)?.name ?? "campanie";
  return (
    <FoldSection title="Scor pe campanie" lead={<span className="md:hidden">{excluded ? `Exclus din ${current}` : `${fmtScore(s.score)} pentru ${current}`}</span>}>
      <select
        aria-label="Campania pentru scor"
        value={campaignId}
        onChange={(e) => onCampaign(e.target.value)}
        className="h-11 w-full truncate rounded-full bg-wash px-4 text-base font-medium text-ink md:h-10 md:text-sm"
      >
        {campaigns.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <div className="mt-4 flex items-center gap-5">
        {excluded ? (
          <Ring value={1} size={84} stroke={6} color="#d62839">
            <span className="text-sm text-flag">exclus</span>
          </Ring>
        ) : (
          <Ring value={s.score} size={84} stroke={6}>
            <span className="text-lg">
              <LiveScore campaignId={campaignId} influencerId={inf.id} score={s.score} />
            </span>
          </Ring>
        )}
        <div className="min-w-0 flex-1 space-y-2 text-sm">
          {(
            [
              ["Potrivire", s.fit, "#2f5bea"],
              ["Risc", s.risk, "#15171c"],
              ["Penalizare", s.penalty, "#8b90a0"],
            ] as const
          ).map(([k, v, c]) => (
            <div key={k} className="grid grid-cols-[5.5rem_1fr_2.25rem] items-center gap-2">
              <span className="text-muted">{k}</span>
              <ScoreBar value={v} color={c} />
              <span className="text-right text-ink tabular-nums">{fmtScore(v)}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="mt-3 flex items-center gap-5 text-sm font-medium text-cobalt">
        <button type="button" onClick={() => setWhy(!why)} aria-expanded={why} className="min-h-11 hover:underline md:min-h-8">
          {why ? "Ascunde explicația" : "De ce acest scor?"}
        </button>
        <Link href={`/campaigns/${campaignId}/graf`} className="inline-flex min-h-11 items-center hover:underline md:min-h-8">
          Vezi în graf
        </Link>
      </div>
      {why && (
        <div className="mt-3 border-t border-line pt-3">
          <ScoreExplanation result={s} handles={handles} videoUrls={videoUrls} />
        </div>
      )}
    </FoldSection>
  );
}

const NEIGHBORS_SHOWN = 6;

export function Neighbors({ inf }: { inf: Inf }) {
  const [all, setAll] = useState(false);
  const list = inf.neighbors
    .map((e) => {
      const affinityOnly = e.weight < 0.1 && e.affinity > 0;
      return { other: e.source.id === inf.id ? e.target : e.source, e, affinityOnly, value: affinityOnly ? e.affinity : e.weight };
    })
    // întâi legăturile directe, apoi cele care au doar un sunet sau un brand comun
    .sort((a, b) => Number(a.affinityOnly) - Number(b.affinityOnly) || b.value - a.value);
  return (
    <FoldSection
      title="Vecini în graf"
      lead={
        list.length ? (
          <>
            <span className="max-md:hidden">{plural(list.length, "cont legat", "conturi legate")} prin clipuri, sunete sau branduri</span>
            <span className="flex items-center gap-2 pt-1 md:hidden">
              <AvatarStack people={list.map((x) => x.other)} size={28} max={5} /> {plural(list.length, "cont", "conturi")}
            </span>
          </>
        ) : (
          "Nicio relație găsită în clipuri"
        )
      }
    >
      <ul className="space-y-1">
        {(all ? list : list.slice(0, NEIGHBORS_SHOWN)).map(({ other, e, affinityOnly, value }) => (
          <li key={other.id}>
            <Link href={`/influencer/${other.id}`} className="group flex min-h-14 items-center gap-3 py-1.5">
              <Avatar handle={other.handle} name={other.displayName} size={40} state={other.isAnalyzed ? "analyzed" : "external"} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate font-medium text-ink group-hover:text-cobalt">@{other.handle}</span>
                  <span className="text-xs text-muted tabular-nums">{fmtScore(value)}</span>
                </span>
                <ScoreBar value={value} color={affinityOnly ? "#a3a8b5" : "#2f5bea"} className="mt-1 h-1!" />
                <span className="mt-1 block text-xs text-muted">
                  {Object.entries(e.breakdown as Record<string, number>)
                    .map(([k, n]) => `${n} × ${INTERACTION_LABEL[k.toUpperCase()]?.toLowerCase() ?? k}`)
                    .join(", ")}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {list.some((x) => x.affinityOnly) && <p className="mt-2 text-xs text-muted">Bara gri: doar afinitate, adică un sunet sau un brand comun.</p>}
      {list.length > NEIGHBORS_SHOWN && (
        <button type="button" onClick={() => setAll(!all)} className="min-h-11 text-sm font-medium text-cobalt hover:underline md:min-h-8">
          {all ? "Arată mai puțini" : `Arată toți cei ${list.length}`}
        </button>
      )}
    </FoldSection>
  );
}

export function Alerts({ inf }: { inf: Inf }) {
  if (!inf.alerts.length) return null;
  const unread = inf.alerts.filter((a) => !a.readAt).length;
  return (
    <FoldSection title="Alerte" lead={`${plural(inf.alerts.length, "alertă", "alerte")}${unread ? `, ${plural(unread, "necitită", "necitite")}` : ""}`}>
      <ul className="divide-y divide-line">
        {inf.alerts.map((a) => (
          <li key={a.id} className="py-3 text-sm first:pt-0">
            <p className={a.readAt ? "text-muted" : "font-medium text-ink"}>{a.title}</p>
            <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
              <SeverityBadge severity={a.severity} />
              {ALERT_TYPE_LABEL[a.type] ?? a.type}, {fmtAgo(a.createdAt)}
              <VideoChips ids={a.videos.map((v) => v.id)} max={3} />
            </p>
          </li>
        ))}
      </ul>
    </FoldSection>
  );
}

const STEPS = [
  { key: "added", label: "Adăugat", hint: "Contul e în lista conturilor urmărite." },
  { key: "download", label: "Descărcare", hint: "Clipurile și metadatele lor." },
  { key: "transcribe", label: "Transcriere și cadre", hint: "Textul vorbit și ce se vede în imagine." },
  { key: "dossier", label: "Dosar și graf", hint: "Fiecare clip actualizează dosarul, relațiile și întrebările urmărite." },
];

/** Starea unui cont adăugat și încă neanalizat (02, „Adăugarea unui influencer”). Pe telefon pașii stau unul sub altul. */
export function Pipeline({ inf }: { inf: Inf }) {
  const current = inf.videoCount === 0 ? 1 : inf.processedCount === 0 ? 2 : 3;
  return (
    <section className="border-t border-line pt-4 md:pt-6">
      <h2 className="text-lg font-semibold text-ink">Analiza contului</h2>
      <p className="mt-0.5 max-w-[75ch] text-sm text-muted">
        {inf.videoCount === 0 ? `Adăugat ${fmtAgo(inf.addedAt)}. Clipurile nu au fost descărcate încă.` : `${clipsCount(inf.videoCount)} descărcate, ${inf.processedCount} procesate.`} Dosarul, profilul și
        scorurile apar după procesare.
      </p>
      <ol className="mt-5 grid gap-4 md:grid-cols-4">
        {STEPS.map((s, i) => {
          const done = i < current;
          const now = i === current;
          return (
            <li key={s.key} aria-current={now ? "step" : undefined} className={`border-l-2 pl-3 text-sm md:border-t-2 md:border-l-0 md:pt-3 md:pl-0 ${done ? "border-ink" : now ? "border-cobalt" : "border-line"}`}>
              <span className={`block font-medium ${done || now ? "text-ink" : "text-muted"}`}>{s.label}</span>
              <span className={`text-xs ${now ? "text-cobalt" : "text-muted"}`}>{done ? "gata" : now ? "în curs" : "urmează"}</span>
              <span className="mt-0.5 block text-xs text-muted">{s.hint}</span>
            </li>
          );
        })}
      </ol>
      {DATA_MODE === "mocks" && <p className="mt-3 text-sm text-muted">În modul fictiv nu se descarcă nimic: contul rămâne în coadă, iar site-ul nu inventează conținut pentru un cont real.</p>}
    </section>
  );
}

/** Nod extern: apare doar în relațiile altora. Poate fi trecut în lista conturilor urmărite. */
export function ExternalAccount({ inf, onTracked }: { inf: Inf; onTracked: () => void }) {
  const [state, add] = useMutation(AddInfluencerDocument);
  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
      <section className="border-t border-line pt-4 md:pt-6">
        <h2 className="text-lg font-semibold text-ink">Cont extern, neanalizat</h2>
        <p className="mt-1 max-w-[65ch] text-sm leading-relaxed text-muted">
          Apare doar în mențiunile sau colaborările altor influenceri. Nu are dosar, iar riscul lui este necunoscut, nu zero, așa că nu penalizează pe nimeni în graf.
        </p>
        <Button
          className="mt-4 max-md:w-full"
          loading={state.fetching}
          onClick={() => add({ input: { platform: inf.platform, handle: inf.handle, inRoster: false, questions: [] } }).then((r) => r.data && onTracked())}
        >
          Urmărește și analizează contul
        </Button>
        <p className="mt-2 text-xs text-muted">Brief-ul de urmărire se poate adăuga după, din pagina contului.</p>
        <div className="mt-2">
          <ErrorBox error={state.error} />
        </div>
      </section>
      <Neighbors inf={inf} />
    </div>
  );
}
