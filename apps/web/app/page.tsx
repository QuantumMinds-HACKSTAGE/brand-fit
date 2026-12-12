"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "urql";
import { CampaignPanelDocument, CampaignTeamDocument, GraphPageDocument, ScoreCampaignDocument, type GraphPageQuery } from "@/gql/graphql";
import { useRefetchOnActivity } from "@/components/activity/ActivityContext";
import { Ranking } from "@/components/campaigns/Ranking";
import { EdgePanel } from "@/components/graph/EdgePanel";
import { GraphView, edgeKey } from "@/components/graph/GraphView";
import { NodePanel } from "@/components/graph/NodePanel";
import { Button, ErrorBox, Loading } from "@/components/ui";
import { fmtScore } from "@/lib/format";

type Selection = { kind: "node"; id: string } | { kind: "edge"; source: string; target: string } | null;

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <GraphPage />
    </Suspense>
  );
}

function GraphPage() {
  const sp = useSearchParams();
  const router = useRouter();
  const campaignId = sp.get("campaign");
  const showTeam = sp.get("team") === "1";

  const setParams = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) v ? p.set(k, v) : p.delete(k);
    router.replace(p.size ? `/?${p}` : "/");
  };

  const [{ data, error }, refetchGraph] = useQuery({ query: GraphPageDocument, variables: { campaignId } });
  useRefetchOnActivity(refetchGraph);
  const last = useRef<GraphPageQuery | undefined>(undefined);
  if (data) last.current = data;
  const graphData = data ?? last.current;

  const [{ data: panel, fetching: panelLoading }, refetchPanel] = useQuery({
    query: CampaignPanelDocument,
    variables: { id: campaignId ?? "" },
    pause: !campaignId,
  });
  useRefetchOnActivity((o) => campaignId && refetchPanel(o));
  const [{ data: team }] = useQuery({ query: CampaignTeamDocument, variables: { id: campaignId ?? "", k: 4 }, pause: !campaignId || !showTeam });
  const [scoring, scoreCampaign] = useMutation(ScoreCampaignDocument);

  const [selection, setSelection] = useState<Selection>(null);
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const [layoutNonce, setLayoutNonce] = useState(0);

  const nodes = useMemo(() => graphData?.graph.nodes ?? [], [graphData]);
  const edges = useMemo(() => graphData?.graph.edges ?? [], [graphData]);
  const handles = useMemo(() => new Map(nodes.map((n) => [n.id, n.handle])), [nodes]);
  const teamIds = useMemo(
    () => (showTeam && team?.campaign?.team ? new Set(team.campaign.team.members.map((m) => m.influencer.id)) : null),
    [showTeam, team],
  );
  const campaign = panel?.campaign;

  const rescore = async () => {
    if (!campaignId) return;
    await scoreCampaign({ id: campaignId });
    refetchGraph({ requestPolicy: "network-only" });
    refetchPanel({ requestPolicy: "network-only" });
  };

  const selectNode = (id: string) => {
    setSelection({ kind: "node", id });
    setFocus({ id, n: Date.now() });
  };

  return (
    <div className="absolute inset-0 flex">
      {/* Graful */}
      <div className="relative min-w-0 flex-1 bg-[radial-gradient(circle_at_1px_1px,#e2e8f0_1px,transparent_0)] [background-size:22px_22px]">
        <GraphView
          nodes={nodes}
          edges={edges}
          hasCampaign={!!campaignId}
          selectedNodeId={selection?.kind === "node" ? selection.id : null}
          selectedEdgeKey={selection?.kind === "edge" ? edgeKey(selection.source, selection.target) : null}
          focus={focus}
          highlightIds={teamIds}
          layoutNonce={layoutNonce}
          onNodeClick={(id) => setSelection({ kind: "node", id })}
          onEdgeClick={(source, target) => setSelection({ kind: "edge", source, target })}
          onBackgroundClick={() => setSelection(null)}
        />

        <div className="pointer-events-none absolute inset-0 flex flex-col gap-3 p-4">
          <div className="pointer-events-auto flex items-center gap-2 self-start rounded-xl border border-slate-200 bg-white/95 px-3 py-2 shadow-sm backdrop-blur">
            <span className="text-sm text-slate-500">{nodes.length} influenceri · {edges.length} relații</span>
            <Button variant="ghost" onClick={() => setLayoutNonce((n) => n + 1)} title="Recalculează pozițiile nodurilor">
              Rearanjează
            </Button>
          </div>
          <ErrorBox error={error} />
          <div className="min-h-0 flex-1">
            {selection?.kind === "node" && (
              <NodePanel id={selection.id} campaignId={campaignId} lambda={campaign?.lambda} handles={handles} onClose={() => setSelection(null)} />
            )}
            {selection?.kind === "edge" && (
              <EdgePanel source={selection.source} target={selection.target} campaignId={campaignId} onClose={() => setSelection(null)} />
            )}
          </div>
          <Legend hasCampaign={!!campaignId} />
        </div>
      </div>

      {/* Panoul de campanie */}
      <aside className="flex w-[360px] shrink-0 flex-col border-l border-slate-200 bg-white">
        <div className="space-y-3 border-b border-slate-100 p-4">
          <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500" htmlFor="campaign-select">
            Campanie
          </label>
          <select
            id="campaign-select"
            value={campaignId ?? ""}
            onChange={(e) => {
              setSelection(null);
              setParams({ campaign: e.target.value || null, team: null });
            }}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
          >
            <option value="">Fără campanie (doar graful)</option>
            {graphData?.campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {campaignId && (
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={rescore} loading={scoring.fetching}>
                Scorează
              </Button>
              <Button variant={showTeam ? "primary" : "secondary"} onClick={() => setParams({ team: showTeam ? null : "1" })}>
                {showTeam ? "Ascunde echipa" : "Echipa propusă"}
              </Button>
              <Link href={`/campaigns/${campaignId}`} className="ml-auto text-sm text-sky-700 hover:underline">
                Detalii →
              </Link>
            </div>
          )}
          {campaign && (
            <p className="text-xs text-slate-500">
              λ = {campaign.lambda.toFixed(1)} · scor = fit × (1 − risc) × (1 − λ × penalizare)
              {showTeam && team?.campaign?.team && <> · obiectiv echipă {fmtScore(team.campaign.team.objective)}</>}
            </p>
          )}
          <ErrorBox error={scoring.error} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!campaignId && (
            <p className="p-4 text-sm leading-relaxed text-slate-500">
              Alege o campanie ca să colorezi nodurile după scor, să vezi clasamentul și muchiile care penalizează. Sau{" "}
              <Link href="/campaigns" className="text-sky-700 hover:underline">
                creează un brief nou
              </Link>
              .
            </p>
          )}
          {campaignId && panelLoading && !campaign && <Loading />}
          {campaign && (
            <Ranking
              compact
              rows={campaign.scores}
              campaignId={campaign.id}
              selectedId={selection?.kind === "node" ? selection.id : null}
              onSelect={selectNode}
              teamIds={teamIds ?? undefined}
            />
          )}
        </div>
      </aside>
    </div>
  );
}

function Legend({ hasCampaign }: { hasCampaign: boolean }) {
  return (
    <div className="pointer-events-auto self-start rounded-xl border border-slate-200 bg-white/95 px-3 py-2 text-xs text-slate-600 shadow-sm backdrop-blur">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        {hasCampaign ? (
          <span className="flex items-center gap-1.5">
            <span className="h-3 w-16 rounded-full bg-gradient-to-r from-slate-300 to-green-600" /> scor 0 → 1
          </span>
        ) : (
          <span className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-full bg-slate-500" /> analizat
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full border border-dashed border-slate-400 bg-slate-200" /> extern, neanalizat
        </span>
        {hasCampaign && (
          <span className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-full border-[3px] border-rose-600 bg-white" /> risc ≥ 0.3
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full bg-amber-300" /> alerte necitite
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-1 w-6 rounded bg-slate-400" /> apropiere (grosime = w)
        </span>
        {hasCampaign && (
          <span className="flex items-center gap-1.5">
            <span className="h-1 w-6 rounded bg-rose-600" /> penalizează
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <span className="w-6 border-t-2 border-dashed border-slate-300" /> doar afinitate
        </span>
        <span>mărime = followeri</span>
      </div>
    </div>
  );
}
