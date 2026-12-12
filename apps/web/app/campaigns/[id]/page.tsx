"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery } from "urql";
import { CampaignDetailDocument, ScoreCampaignDocument, SetCampaignActiveDocument, UpdateCampaignParsedDocument } from "@/gql/graphql";
import { useRefetchOnActivity } from "@/components/activity/ActivityContext";
import { ParsedBriefEditor } from "@/components/campaigns/ParsedBriefEditor";
import { Ranking } from "@/components/campaigns/Ranking";
import { Button, Card, ErrorBox, Loading, Pill } from "@/components/ui";
import { fmtDate, fmtScore } from "@/lib/format";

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

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link href="/campaigns" className="text-xs text-slate-500 hover:text-slate-900">← Campanii</Link>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-semibold tracking-tight text-slate-900">
            {c.name}
            <Pill tone={c.active ? "emerald" : "slate"}>{c.active ? "activă" : "inactivă"}</Pill>
          </h1>
          <p className="text-sm text-slate-500">
            creată {fmtDate(c.createdAt)} · λ {c.lambda.toFixed(1)} · monitorizarea recalculează doar campaniile active
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" loading={toggling.fetching} onClick={() => setActive({ id: c.id, active: !c.active }).then(reload)}>
            {c.active ? "Dezactivează" : "Activează"}
          </Button>
          <Link href={`/?campaign=${c.id}&team=1`} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-50">
            Vezi în graf
          </Link>
          <Button loading={scoring.fetching} onClick={() => score({ id: c.id }).then(reload)}>
            Scorează
          </Button>
        </div>
      </div>
      <ErrorBox error={scoring.error ?? toggling.error} />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          <Card title="Brief">
            <p className="whitespace-pre-line text-sm leading-relaxed text-slate-700">{c.brief}</p>
          </Card>
          <Card title="Brief parsat" actions={<span className="text-xs text-slate-400">corectează înainte de scorare</span>}>
            <ParsedBriefEditor
              parsed={c.parsed}
              criteria={data?.criteria ?? []}
              saving={saving.fetching}
              onSave={(parsed) => save({ id: c.id, parsed }).then(reload)}
            />
            <div className="mt-3">
              <ErrorBox error={saving.error} />
              {saving.data && !saving.error && <p className="text-sm text-emerald-700">Salvat. Apasă „Scorează” ca să recalculezi clasamentul.</p>}
            </div>
          </Card>
        </div>

        <div className="space-y-5">
          <Card
            title={`Echipa propusă (${TEAM_SIZE})`}
            actions={c.team && <span className="font-mono text-xs text-slate-500">obiectiv {fmtScore(c.team.objective)}</span>}
          >
            {c.team ? (
              <>
                <ul className="grid grid-cols-2 gap-2">
                  {c.team.members.map((m) => (
                    <li key={m.influencer.id}>
                      <Link href={`/influencer/${m.influencer.id}?campaign=${c.id}`} className="block rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 hover:bg-amber-50">
                        <span className="text-sm font-medium text-slate-900">★ @{m.influencer.handle}</span>
                        <span className="mt-0.5 block font-mono text-xs text-slate-600">scor {fmtScore(m.score)} · fit {fmtScore(m.fit)}</span>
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
          <Card title="Clasament" className="overflow-hidden">
            <div className="-m-4">
              <Ranking rows={c.scores} campaignId={c.id} lambda={c.lambda} teamIds={teamIds} />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
