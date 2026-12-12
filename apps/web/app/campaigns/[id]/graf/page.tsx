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

  if (!panelLoading && panel && !campaign) return <p className="p-6 text-muted">Campania nu există.</p>;

  return (
    // bara de sus are 64px pe desktop; pe telefon graful stă deasupra și clasamentul sub el
    <div className="flex flex-col md:h-[calc(100dvh-4rem-1px)]">
      <div className="border-b border-line bg-white px-4 pt-4 md:px-6">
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
                  className="rounded-lg border border-line bg-white px-2.5 py-1.5 text-sm"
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

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="flex min-w-0 flex-col md:flex-1">
          {/* comenzile stau deasupra grafului, nu peste noduri */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-4 py-2 md:px-6">
            <span className="text-sm text-muted tabular-nums">
              {nodes.length} noduri, {edges.length} relații
            </span>
            <label className="flex min-h-11 items-center gap-2 text-sm text-ink md:min-h-0" title="Ascunde influencerii cu scor sub 0.3, dar păstrează vecinii candidaților, ca penalizările să rămână vizibile">
              <input type="checkbox" checked={onlyCandidates} onChange={(e) => setParams({ candidati: e.target.checked ? "1" : null })} />
              doar candidații și vecinii lor
            </label>
            <button onClick={() => setLayoutNonce((n) => n + 1)} className="ml-auto min-h-11 text-sm font-medium text-cobalt md:min-h-0" title="Reașază nodurile pe inele">
              Rearanjează
            </button>
          </div>
          <ErrorBox error={error ?? panelError ?? scoring.error} />
          <div className="relative h-[60dvh] min-h-0 shrink-0 bg-white md:h-auto md:flex-1">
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
          </div>
          <details className="border-t border-line px-4 md:px-6">
            <summary className="flex h-10 cursor-pointer items-center text-sm text-muted">Legendă</summary>
            <div className="pb-3">
              <Legend />
            </div>
          </details>
        </div>

        {/* coloana din dreapta: detaliile nodului sau ale muchiei alese, altfel clasamentul */}
        <aside className="flex w-full shrink-0 flex-col border-line bg-white max-md:border-t md:w-[340px] md:border-l lg:w-[380px]">
          {selection?.kind === "node" ? (
            <NodePanel id={selection.id} campaignId={campaignId} lambda={campaign?.lambda} handles={handles} onClose={() => setSelection(null)} />
          ) : selection?.kind === "edge" ? (
            <EdgePanel source={selection.source} target={selection.target} campaignId={campaignId} onClose={() => setSelection(null)} />
          ) : (
            <>
              <div className="space-y-1 border-b border-line px-4 py-3">
                <h2 className="flex items-center gap-1.5 text-sm font-medium text-ink">
                  Clasament
                  <Hint text="Click pe un rând centrează nodul în graf și deschide explicația scorului." />
                </h2>
                {campaign && (
                  <p className="text-xs text-muted">
                    scor = fit × (1 − risc) × (1 − λ {campaign.lambda.toFixed(1)} × penalizare)
                    {showTeam && team?.campaign?.team && <> · obiectiv echipă {fmtScore(team.campaign.team.objective)}</>}
                  </p>
                )}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {panelLoading && !campaign && <Loading />}
                {campaign && <Ranking compact rows={campaign.scores} campaignId={campaign.id} selectedId={null} onSelect={selectNode} teamIds={teamIds ?? undefined} />}
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}

function Legend() {
  return (
    <div className="text-xs text-muted">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-16 rounded-full bg-gradient-to-r from-[#d7dae1] to-[#1c7c4c]" /> scor 0 → 1
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full border border-dashed border-[#a3a8b5] bg-[#e3e5ea]" /> extern, neanalizat
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full border-2 border-dotted border-cobalt bg-[#e8eefd]" /> adăugat, în coadă
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full border-[3px] border-flag bg-white" /> risc propriu ≥ 0.3 (din condițiile excluse)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full bg-check-fill" /> alerte necitite
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-1 w-6 rounded bg-[#a3a8b5]" /> apropiere (grosime = w)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-1 w-6 rounded bg-flag" /> penalizează
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-6 border-t-2 border-dashed border-[#c9cdd6]" /> doar brand comun
        </span>
        <span>mărime = urmăritori</span>
        <span>numele conturilor neurmărite apare la atingere</span>
      </div>
    </div>
  );
}
