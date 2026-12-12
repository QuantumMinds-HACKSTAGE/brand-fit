"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ParsedBrief, ScoreExplanation as ExplanationSchema } from "@brand-fit/shared";
import { useMutation, useQuery } from "urql";
import { CampaignDetailDocument, ScoreCampaignDocument, SetCampaignActiveDocument, UpdateCampaignParsedDocument } from "@/gql/graphql";
import { useRefetchOnActivity } from "@/components/activity/ActivityContext";
import { CampaignHeader } from "@/components/campaigns/CampaignHeader";
import { ParsedBriefEditor } from "@/components/campaigns/ParsedBriefEditor";
import { Ranking } from "@/components/campaigns/Ranking";
import { Button, Card, ErrorBox, Hint, Loading, Pill } from "@/components/ui";
import { RISK_THRESHOLD, fmtDate, fmtScore, scoreColor } from "@/lib/format";
import { Avatar } from "@/components/visual";

const TEAM_SIZE = 4;

export default function CampaignPage() {
  const { id } = useParams<{ id: string }>();
  const [{ data, fetching, error }, refetch] = useQuery({ query: CampaignDetailDocument, variables: { id, k: TEAM_SIZE } });
  useRefetchOnActivity(refetch);
  const [saving, save] = useMutation(UpdateCampaignParsedDocument);
  const [scoring, score] = useMutation(ScoreCampaignDocument);
  const [toggling, setActive] = useMutation(SetCampaignActiveDocument);

  if (fetching && !data) return <Loading />;
  if (error) return <div className="p-6"><ErrorBox error={error} /></div>;
  const c = data?.campaign;
  if (!c) return <p className="p-6 text-slate-500">Campania nu există.</p>;

  const reload = () => refetch({ requestPolicy: "network-only" });
  const teamIds = new Set(c.team?.members.map((m) => m.influencer.id) ?? []);
  const candidates = c.scores.filter((s) => s.score >= 0.3).length;
  const risky = c.scores.filter((s) => s.risk >= RISK_THRESHOLD).length;
  const penalized = c.scores.filter((s) => s.penalty > 0).length;

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-6">
      <CampaignHeader
        id={c.id}
        name={c.name}
        active={c.active}
        tab="detalii"
        meta={
          <>
            creată {fmtDate(c.createdAt)} · λ {c.lambda.toFixed(1)} · {c.scores.length} influenceri scorați, {candidates} candidați (scor ≥ 0.3), {risky} cu risc propriu ≥{" "}
            {RISK_THRESHOLD}, {penalized} penalizați de vecini
          </>
        }
        actions={
          <>
            <Button
              variant="secondary"
              loading={toggling.fetching}
              onClick={() => setActive({ id: c.id, active: !c.active }).then(reload)}
              title="Monitorizarea recalculează și verifică doar campaniile active"
            >
              {c.active ? "Dezactivează" : "Activează"}
            </Button>
            <Link href={`/campaigns/${c.id}/graf?team=1`} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-50">
              Vezi echipa în graf
            </Link>
            <Button loading={scoring.fetching} onClick={() => score({ id: c.id }).then(reload)} title="Recalculează scorurile după ultimele corecturi ale brief-ului">
              Scorează
            </Button>
          </>
        }
      />
      <ErrorBox error={scoring.error ?? toggling.error} />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          <Card title="Brief">
            <p className="whitespace-pre-line text-sm leading-relaxed text-slate-700">{c.brief}</p>
          </Card>
          <Card title="Brief parsat" actions={<span className="text-xs text-slate-400">corectează înainte de scorare</span>}>
            <ParsedBriefEditor parsed={c.parsed} criteria={data?.criteria ?? []} saving={saving.fetching} onSave={(parsed) => save({ id: c.id, parsed }).then(reload)} />
            <div className="mt-3">
              <ErrorBox error={saving.error} />
              {saving.data && !saving.error && <p className="text-sm text-emerald-700">Salvat. Apasă „Scorează” ca să recalculezi clasamentul.</p>}
            </div>
          </Card>
        </div>

        <div className="space-y-5">
          <Exclusions parsed={c.parsed} scores={c.scores} />
          <Card title={`Echipa propusă (${TEAM_SIZE})`} actions={c.team && <span className="text-xs text-muted">obiectiv {fmtScore(c.team.objective)}</span>}>
            {c.team ? (
              <>
                <ul className="grid grid-cols-2 gap-2">
                  {c.team.members.map((m) => (
                    <li key={m.influencer.id}>
                      <Link href={`/influencer/${m.influencer.id}?campaign=${c.id}`} className="flex items-center gap-2.5 rounded-xl bg-amber-50 px-3 py-2 hover:bg-amber-100/70">
                        <Avatar handle={m.influencer.handle} name={m.influencer.displayName} size={36} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-ink">@{m.influencer.handle}</span>
                          <span className="block text-[11px] text-muted">fit {fmtScore(m.fit)}{m.risk > 0 && `, risc ${fmtScore(m.risk)}`}</span>
                        </span>
                        <span className="font-display text-lg font-semibold tabular-nums" style={{ color: scoreColor(m.score) }}>
                          {fmtScore(m.score)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs text-slate-500">
                  Greedy: Σ scor + β × Σ apropiere între membri ({c.team.internalEdges.length} relații interne). Exclus din start: scor sub 0.3 sau excludere hard.
                </p>
              </>
            ) : (
              <p className="text-sm text-slate-500">Nu există suficienți candidați cu scor ≥ 0.3.</p>
            )}
          </Card>
        </div>
      </div>

      <Card
        title={
          <span className="flex items-center gap-1.5">
            Clasament
            <Hint text="Click pe un rând pentru explicația completă, până la clipuri. scor = fit × (1 − risc) × (1 − λ × penalizare)." />
          </span>
        }
        actions={<span className="font-mono text-xs text-slate-500">scor = fit × (1 − risc) × (1 − λ {c.lambda.toFixed(1)} × penalizare)</span>}
        className="overflow-hidden"
      >
        <div className="-m-4">
          <Ranking rows={c.scores} campaignId={c.id} lambda={c.lambda} teamIds={teamIds} />
        </div>
      </Card>
    </div>
  );
}

/** Ce a găsit fiecare condiție exclusă: la câți influenceri e riscul propriu principal (04, condition_checks). */
function Exclusions({ parsed, scores }: { parsed: unknown; scores: { influencer: { id: string; handle: string }; risk: number; explanation: unknown }[] }) {
  const p = ParsedBrief.safeParse(parsed);
  if (!p.success) return null;
  const owners = (cond: string, criterionId: string | null) =>
    scores.filter((s) => {
      const ex = ExplanationSchema.safeParse(s.explanation);
      const own = ex.success ? ex.data.own_risk : null;
      return own && s.risk > 0 && (criterionId ? own.criterion_id === criterionId : own.condition === cond);
    });
  return (
    <Card
      title={
        <span className="flex items-center gap-1.5">
          Condiții excluse
          <Hint text="Fiecare condiție se caută în clipurile tuturor influencerilor analizați. Lista arată influencerii la care condiția e riscul propriu principal." />
        </span>
      }
    >
      {p.data.excluded.length === 0 && <p className="text-sm text-slate-500">Brief-ul nu exclude nimic: riscul propriu e 0 pentru toți.</p>}
      <ul className="space-y-3">
        {p.data.excluded.map((x, i) => {
          const hit = owners(x.condition, x.criterion_id);
          return (
            <li key={i} className="text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-slate-900">„{x.condition}”</span>
                {x.hard && <Pill tone="rose">hard</Pill>}
                {x.criterion_id && <Pill tone="sky">scorul de {x.criterion_id}</Pill>}
                <span className="ml-auto font-mono text-xs text-slate-500">severitate {x.severity.toFixed(1)}</span>
              </div>
              <p className="mt-0.5 text-xs text-slate-600">
                {hit.length ? (
                  <>
                    Risc principal la {hit.length}:{" "}
                    {hit.map((s, k) => (
                      <span key={s.influencer.id}>
                        {k > 0 && ", "}
                        <Link href={`/influencer/${s.influencer.id}`} className="text-sky-700 hover:underline">
                          @{s.influencer.handle}
                        </Link>{" "}
                        <span className="font-mono text-slate-500">{fmtScore(s.risk)}</span>
                      </span>
                    ))}
                  </>
                ) : (
                  "Negăsită ca risc principal la niciun influencer analizat."
                )}
              </p>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
