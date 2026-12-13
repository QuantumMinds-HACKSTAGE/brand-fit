"use client";

// O campanie: echipa propusă ca poze, apoi clasamentul cu motivul fiecărui loc. Brief-ul stă alături, pe telefon dedesubt.

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "urql";
import { CampaignDetailDocument, ScoreCampaignDocument, SetCampaignActiveDocument, UpdateCampaignParsedDocument } from "@/gql/graphql";
import { useRefetchOnActivity } from "@/components/activity/ActivityContext";
import { BriefSummary } from "@/components/campaigns/BriefSummary";
import { CampaignHeader } from "@/components/campaigns/CampaignHeader";
import { Modal } from "@/components/campaigns/Modal";
import { ParsedBriefEditor } from "@/components/campaigns/ParsedBriefEditor";
import { Ranking } from "@/components/campaigns/Ranking";
import { CANDIDATE_MIN, isExcluded } from "@/components/campaigns/risk";
import { CreatorPhoto } from "@/components/home/CreatorPhoto";
import { count } from "@/components/home/signals";
import { Button, ErrorBox, LiveScore, Spinner } from "@/components/ui";
import { fmtDate, fmtScore } from "@/lib/format";

const FRAME = "mx-auto max-w-[1440px] px-4 pt-4 pb-12 md:px-6 md:pt-6";

/** Cât de des întrebăm serverul cât a avansat analiza. */
const POLL_MS = 2500;

export default function CampaignPage() {
  const { id } = useParams<{ id: string }>();
  // fără k: echipa are mărimea cerută în brief („top 10”), altfel 4
  const [{ data, fetching, error }, refetch] = useQuery({ query: CampaignDetailDocument, variables: { id } });
  useRefetchOnActivity(refetch);
  const analyzing = data?.campaign?.status === "ANALYZING";
  // cât timp analiza rulează în fundal, pagina se reîmprospătează singură până la „ready”
  useEffect(() => {
    if (!analyzing) return;
    const t = setInterval(() => refetch({ requestPolicy: "network-only" }), POLL_MS);
    return () => clearInterval(t);
  }, [analyzing, refetch]);
  const [saving, save] = useMutation(UpdateCampaignParsedDocument);
  const [scoring, score] = useMutation(ScoreCampaignDocument);
  const [toggling, setActive] = useMutation(SetCampaignActiveDocument);
  const [editing, setEditing] = useState(false);

  const c = data?.campaign;
  if (!c)
    return (
      <div className={FRAME}>
        {fetching ? <Skeleton /> : error ? <ErrorBox error={error} /> : <p className="py-12 text-center text-sm text-muted">Campania nu există.</p>}
      </div>
    );

  const reload = () => refetch({ requestPolicy: "network-only" });
  const rescore = () => score({ id: c.id }).then(reload);
  const excluded = c.scores.filter(isExcluded).length;
  const candidates = c.scores.filter((s) => s.score >= CANDIDATE_MIN).length;

  return (
    <div className={FRAME}>
      <CampaignHeader
        id={c.id}
        name={c.name}
        active={c.active}
        tab="detalii"
        meta={
          analyzing
            ? `Creată pe ${fmtDate(c.createdAt)}. În analiză.`
            : `Creată pe ${fmtDate(c.createdAt)}. ${count(c.scores.length, "cont comparat", "conturi comparate")}: ${candidates} cu scor bun, ${excluded} ${excluded === 1 ? "exclus" : "excluse"} de brief.`
        }
        actions={
          <>
            <Button loading={scoring.fetching || analyzing} disabled={analyzing} onClick={rescore} title="Reface scorurile după ultimele corecturi și clipuri" className="h-11 md:h-10">
              Recalculează
            </Button>
            <Button
              variant="secondary"
              loading={toggling.fetching}
              onClick={() => setActive({ id: c.id, active: !c.active }).then(reload)}
              title="Monitorizarea recalculează și verifică doar campaniile active"
              className="h-11 md:h-10"
            >
              {c.active ? "Dezactivează" : "Activează"}
            </Button>
          </>
        }
      />
      <div className="mt-3 empty:hidden">
        <ErrorBox error={error ?? scoring.error ?? toggling.error} />
      </div>

      <div className="mt-6 grid gap-x-12 gap-y-12 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-10">
          {analyzing ? (
            <Analyzing progress={c.progress} />
          ) : (
            <>
              {c.status === "FAILED" && (
                <p role="alert" className="rounded-xl bg-wash px-4 py-3 text-sm text-ink">
                  <span className="font-medium text-flag">Analiza nu s-a terminat.</span> Clasamentul de mai jos e calculat din ce exista deja. Apasă „Recalculează” ca s-o reiei.
                  {c.error && <span className="mt-1 block text-muted">{c.error}</span>}
                </p>
              )}
              {c.summary && <Summary text={c.summary} />}
              <Team campaignId={c.id} team={c.team} />
            </>
          )}
          <section hidden={analyzing}>
            <h2 className="text-lg font-semibold text-ink">Clasament</h2>
            <p className="mb-4 text-sm text-muted">
              Scorul pornește de la potrivirea cu brief-ul și scade dacă apare ceva exclus, în clipurile lui sau la conturile cu care apare des. Apasă pe un rând ca să vezi de ce.
            </p>
            <Ranking rows={c.scores} campaignId={c.id} lambda={c.lambda} teamIds={new Set(c.team?.members.map((m) => m.influencer.id))} />
          </section>
        </div>
        <aside className="border-t border-line pt-8 xl:border-0 xl:pt-0">
          <BriefSummary brief={c.brief} parsed={c.parsed} criteria={data.criteria} scores={c.scores} onEdit={() => setEditing(true)} />
        </aside>
      </div>

      <Modal open={editing} onClose={() => setEditing(false)} title="Ce am înțeles din brief">
        <ParsedBriefEditor
          parsed={c.parsed}
          criteria={data.criteria}
          saving={saving.fetching}
          onSave={async (parsed) => {
            const r = await save({ id: c.id, parsed });
            if (r.error) return;
            setEditing(false);
            // corectura pornește singură analiza (fit doar pentru ce s-a schimbat, riscuri, scor, rezumat)
            await reload();
          }}
        />
        <div className="mt-3 empty:hidden">
          <ErrorBox error={saving.error} />
        </div>
      </Modal>
    </div>
  );
}

type TeamData = { members: { influencer: { id: string; handle: string; displayName?: string | null }; score: number }[]; internalEdges: unknown[]; objective: number } | null | undefined;

function Team({ campaignId, team }: { campaignId: string; team: TeamData }) {
  if (!team?.members.length) return <p className="text-sm text-muted">Nu se poate propune o echipă: niciun cont nu are scorul cel puțin {fmtScore(CANDIDATE_MIN)}.</p>;
  const links = team.internalEdges.length;
  return (
    <section>
      <div className="mb-3 flex items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-ink">Echipa propusă</h2>
          <p className="text-sm text-muted" title={`Suma scorurilor plus apropierea dintre ei: ${fmtScore(team.objective)}`}>
            Scoruri bune împreună, {links ? `cu ${count(links, "colaborare", "colaborări")} între ei` : "fără colaborări între ei"}
          </p>
        </div>
        <Link href={`/campaigns/${campaignId}/graf?team=1`} className="flex h-11 shrink-0 items-center text-sm font-medium text-cobalt hover:underline md:h-auto">
          Vezi în graf
        </Link>
      </div>
      <ul className={`grid grid-cols-2 gap-x-3 gap-y-5 md:gap-x-5 ${team.members.length > 4 ? "md:grid-cols-5" : "md:grid-cols-4"}`}>
        {team.members.map((m) => (
          <li key={m.influencer.id} className="min-w-0">
            <Link href={`/influencer/${m.influencer.id}?campaign=${campaignId}`} className="group block">
              <CreatorPhoto handle={m.influencer.handle} name={m.influencer.displayName} eager className="rounded-lg" />
              <span className="mt-2.5 flex items-baseline justify-between gap-2">
                <span className="truncate text-sm font-semibold text-ink group-hover:underline md:text-base">{m.influencer.displayName || m.influencer.handle}</span>
                <LiveScore campaignId={campaignId} influencerId={m.influencer.id} score={m.score} className="text-sm font-semibold text-ink md:text-base" />
              </span>
              <span className="block truncate text-xs text-muted">@{m.influencer.handle}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Etapele analizei, în ordinea din server.ts (runAnalysis). */
const STAGES: { key: string; label: string }[] = [
  { key: "brief", label: "Citesc brief-ul" },
  { key: "fit", label: "Compar fiecare creator cu brief-ul" },
  { key: "riscuri", label: "Caut în clipuri ce exclude brief-ul" },
  { key: "scor", label: "Calculez scorurile și echipa" },
  { key: "rezumat", label: "Scriu rezumatul" },
];

function Analyzing({ progress }: { progress?: { stage: string; done: number; total: number } | null }) {
  const at = Math.max(0, STAGES.findIndex((s) => s.key === progress?.stage));
  return (
    <section aria-live="polite" className="rounded-xl bg-wash px-5 py-5 md:px-6">
      <h2 className="flex items-center gap-2.5 text-lg font-semibold text-ink">
        <Spinner className="h-4 w-4" /> Campania e în analiză
      </h2>
      <p className="mt-1 text-sm text-muted">Durează câteva minute. Pagina se actualizează singură; poți pleca și reveni.</p>
      <ol className="mt-4 space-y-2.5 text-sm">
        {STAGES.map((s, i) => {
          const state = i < at ? "done" : i === at ? "now" : "next";
          const counted = state === "now" && progress && progress.total > 1;
          return (
            <li key={s.key} className={state === "next" ? "text-muted" : "text-ink"}>
              <div className="flex items-baseline justify-between gap-3">
                <span className={state === "now" ? "font-medium" : ""}>
                  <span aria-hidden className="mr-2 inline-block w-4 text-center">
                    {state === "done" ? "✓" : state === "now" ? "•" : ""}
                  </span>
                  {s.label}
                </span>
                {counted && (
                  <span className="text-muted tabular-nums">
                    {progress.done} din {progress.total}
                  </span>
                )}
              </div>
              {counted && (
                <div className="mt-1.5 ml-6 h-1.5 rounded-sm bg-line" aria-hidden>
                  <div className="h-full rounded-sm bg-cobalt transition-[width] duration-500" style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Rezumatul scris de model: echipa, de ce, ce rămâne de verificat. */
function Summary({ text }: { text: string }) {
  return (
    <section>
      <h2 className="text-lg font-semibold text-ink">Pe scurt</h2>
      <p className="mt-2 max-w-3xl text-base leading-relaxed whitespace-pre-line text-ink">{text}</p>
      <p className="mt-1.5 text-xs text-muted">Scris automat din fișele creatorilor și din scoruri. Verifică clipurile înainte de o decizie.</p>
    </section>
  );
}

const Skeleton = () => (
  <div role="status" aria-label="Se încarcă campania" className="animate-pulse">
    <div className="mt-6 h-7 w-64 max-w-full rounded bg-wash" />
    <div className="mt-3 h-4 w-80 max-w-full rounded bg-wash" />
    <div className="mt-16 grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-5 xl:max-w-[calc(100%-408px)]">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="aspect-square rounded-lg bg-wash" />
      ))}
    </div>
    {[0, 1, 2].map((i) => (
      <div key={i} className="mt-6 flex items-center gap-4">
        <div className="h-16 w-16 rounded-lg bg-wash" />
        <div className="h-4 w-48 rounded bg-wash" />
      </div>
    ))}
  </div>
);
