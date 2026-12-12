"use client";

// Graful unei campanii: nodurile colorate după scor, muchiile care penalizează, clasamentul alături.
// Graful există doar în contextul unei campanii (06-frontend.md).

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "urql";
import { CampaignPanelDocument, CampaignTeamDocument, GraphPageDocument, ScoreCampaignDocument, type GraphPageQuery } from "@/gql/graphql";
import { useRefetchOnActivity } from "@/components/activity/ActivityContext";
import { CampaignHeader } from "@/components/campaigns/CampaignHeader";
import { Ranking } from "@/components/campaigns/Ranking";
import { EdgePanel } from "@/components/graph/EdgePanel";
import { GraphView, edgeKey } from "@/components/graph/GraphView";
import { NodePanel } from "@/components/graph/NodePanel";
import { Button, ErrorBox, Hint, Loading } from "@/components/ui";
import { RISK_THRESHOLD, fmtScore } from "@/lib/format";

type Selection = { kind: "node"; id: string } | { kind: "edge"; source: string; target: string } | null;

/** Pragul sub care un influencer nu e candidat (același ca la echipa propusă). */
const CANDIDATE_MIN = 0.3;

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <CampaignGraph />
    </Suspense>
  );
}

function CampaignGraph() {
  const { id: campaignId } = useParams<{ id: string }>();
  const sp = useSearchParams();
  const router = useRouter();
  const showTeam = sp.get("team") === "1";
  const onlyCandidates = sp.get("candidati") === "1";

  const setParams = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) v ? p.set(k, v) : p.delete(k);
    router.replace(p.size ? `/campaigns/${campaignId}/graf?${p}` : `/campaigns/${campaignId}/graf`);
  };

  const [{ data, error }, refetchGraph] = useQuery({ query: GraphPageDocument, variables: { campaignId } });
  useRefetchOnActivity(refetchGraph);
  const last = useRef<GraphPageQuery | undefined>(undefined);
  if (data) last.current = data;
  const graphData = data ?? last.current;

  const [{ data: panel, fetching: panelLoading, error: panelError }, refetchPanel] = useQuery({ query: CampaignPanelDocument, variables: { id: campaignId } });
  useRefetchOnActivity(refetchPanel);
  const [{ data: team }] = useQuery({ query: CampaignTeamDocument, variables: { id: campaignId, k: 4 }, pause: !showTeam });
  const [scoring, scoreCampaign] = useMutation(ScoreCampaignDocument);

  const [selection, setSelection] = useState<Selection>(null);
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const [layoutNonce, setLayoutNonce] = useState(0);

  const allNodes = useMemo(() => graphData?.graph.nodes ?? [], [graphData]);
  const allEdges = useMemo(() => graphData?.graph.edges ?? [], [graphData]);

  // „Doar candidații”: nodurile cu scor ≥ 0.3, plus vecinii lor direcți, ca penalizările să rămână vizibile
  const { nodes, edges } = useMemo(() => {
    if (!onlyCandidates) return { nodes: allNodes, edges: allEdges };
    const core = new Set(allNodes.filter((n) => (n.score ?? 0) >= CANDIDATE_MIN).map((n) => n.id));
    const keep = new Set(core);
    for (const e of allEdges) {
      if (core.has(e.source)) keep.add(e.target);
      if (core.has(e.target)) keep.add(e.source);
    }
    return { nodes: allNodes.filter((n) => keep.has(n.id)), edges: allEdges.filter((e) => keep.has(e.source) && keep.has(e.target)) };
  }, [onlyCandidates, allNodes, allEdges]);

  const handles = useMemo(() => new Map(allNodes.map((n) => [n.id, n.handle])), [allNodes]);
  const teamIds = useMemo(
    () => (showTeam && team?.campaign?.team ? new Set(team.campaign.team.members.map((m) => m.influencer.id)) : null),
    [showTeam, team],
  );
  const campaign = panel?.campaign;
  const stats = useMemo(() => {
    const analyzed = allNodes.filter((n) => n.isAnalyzed);
    return {
      candidates: analyzed.filter((n) => (n.score ?? 0) >= CANDIDATE_MIN).length,
      risky: analyzed.filter((n) => (n.risk ?? 0) >= RISK_THRESHOLD).length,
      penalizing: allEdges.filter((e) => e.penalizing).length,
      external: allNodes.length - analyzed.length,
    };
  }, [allNodes, allEdges]);

  const rescore = async () => {
    await scoreCampaign({ id: campaignId });
    refetchGraph({ requestPolicy: "network-only" });
    refetchPanel({ requestPolicy: "network-only" });
  };

  const selectNode = (id: string) => {
    setSelection({ kind: "node", id });
    setFocus({ id, n: Date.now() });
  };

  if (!panelLoading && panel && !campaign) return <p className="p-6 text-slate-500">Campania nu există.</p>;

  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="border-b border-slate-200 bg-white px-6 pt-4">
        <CampaignHeader
          id={campaignId}
          name={campaign?.name}
          active={campaign?.active}
          tab="graf"
          meta={
            campaign && (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  {stats.candidates} candidați (scor ≥ {CANDIDATE_MIN}) · {stats.risky} cu risc propriu ≥ {RISK_THRESHOLD} · {stats.penalizing} muchii care penalizează ·{" "}
                  {stats.external} conturi externe
                </span>
              </span>
            )
          }
          actions={
            <>
              {graphData && graphData.campaigns.length > 1 && (
                <select
                  aria-label="Altă campanie"
                  value={campaignId}
                  onChange={(e) => router.push(`/campaigns/${e.target.value}/graf`)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                >
                  {graphData.campaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                  {!graphData.campaigns.some((c) => c.id === campaignId) && <option value={campaignId}>{campaign?.name ?? campaignId} (inactivă)</option>}
                </select>
              )}
              <Button variant={showTeam ? "primary" : "secondary"} onClick={() => setParams({ team: showTeam ? null : "1" })}>
                {showTeam ? "Ascunde echipa" : "Echipa propusă"}
              </Button>
              <Button onClick={rescore} loading={scoring.fetching} title="Recalculează scorurile tuturor influencerilor pentru această campanie">
                Scorează
              </Button>
            </>
          }
        />
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Graful */}
        <div className="relative min-w-0 flex-1 bg-[radial-gradient(circle_at_1px_1px,#e2e8f0_1px,transparent_0)] [background-size:22px_22px]">
          <GraphView
            nodes={nodes}
            edges={edges}
            hasCampaign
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
            <div className="pointer-events-auto flex flex-wrap items-center gap-3 self-start rounded-xl border border-slate-200 bg-white/95 px-3 py-2 shadow-sm backdrop-blur">
              <span className="text-sm text-slate-500">
                {nodes.length} noduri · {edges.length} relații
              </span>
              <label className="flex items-center gap-1.5 text-sm text-slate-700" title="Ascunde influencerii cu scor sub 0.3, dar păstrează vecinii candidaților, ca penalizările să rămână vizibile">
                <input type="checkbox" checked={onlyCandidates} onChange={(e) => setParams({ candidati: e.target.checked ? "1" : null })} />
                doar candidații și vecinii lor
              </label>
              <Button variant="ghost" onClick={() => setLayoutNonce((n) => n + 1)} title="Recalculează pozițiile nodurilor">
                Rearanjează
              </Button>
            </div>
            <ErrorBox error={error ?? panelError ?? scoring.error} />
            <div className="min-h-0 flex-1">
              {selection?.kind === "node" && (
                <NodePanel id={selection.id} campaignId={campaignId} lambda={campaign?.lambda} handles={handles} onClose={() => setSelection(null)} />
              )}
              {selection?.kind === "edge" && <EdgePanel source={selection.source} target={selection.target} campaignId={campaignId} onClose={() => setSelection(null)} />}
            </div>
            <Legend />
          </div>
        </div>

        {/* Clasamentul */}
        <aside className="flex w-[360px] shrink-0 flex-col border-l border-slate-200 bg-white">
          <div className="space-y-1 border-b border-slate-100 px-4 py-3">
            <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Clasament
              <Hint text="Click pe un rând centrează nodul în graf și deschide explicația scorului." />
            </h2>
            {campaign && (
              <p className="text-xs text-slate-500">
                scor = fit × (1 − risc) × (1 − λ {campaign.lambda.toFixed(1)} × penalizare)
                {showTeam && team?.campaign?.team && <> · obiectiv echipă {fmtScore(team.campaign.team.objective)}</>}
              </p>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {panelLoading && !campaign && <Loading />}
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
    </div>
  );
}

function Legend() {
  return (
    <div className="pointer-events-auto self-start rounded-xl border border-slate-200 bg-white/95 px-3 py-2 text-xs text-slate-600 shadow-sm backdrop-blur">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-16 rounded-full bg-gradient-to-r from-slate-300 to-green-600" /> scor 0 → 1
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full border border-dashed border-slate-400 bg-slate-200" /> extern, neanalizat
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full border-2 border-dotted border-sky-600 bg-sky-100" /> adăugat, în coadă
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full border-[3px] border-rose-600 bg-white" /> risc propriu ≥ 0.3 (din condițiile excluse)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full bg-amber-300" /> alerte necitite
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-1 w-6 rounded bg-slate-400" /> apropiere (grosime = w)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-1 w-6 rounded bg-rose-600" /> penalizează
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-6 border-t-2 border-dashed border-slate-300" /> doar afinitate
        </span>
        <span>mărime = followeri</span>
      </div>
    </div>
  );
}
