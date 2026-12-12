"use client";

// Graful influencerilor cu Cytoscape.js. Codificarea vizuală din 06-frontend.md.
// Pozițiile se salvează după primul layout (localStorage), ca graful să nu se rearanjeze la fiecare scorare.

import cytoscape, { type Core, type EdgeSingular } from "cytoscape";
import { useEffect, useRef } from "react";
import { RISK_THRESHOLD, scoreColor } from "@/lib/format";

export interface GraphNodeData {
  id: string;
  handle: string;
  inRoster: boolean;
  isAnalyzed: boolean;
  /** adăugat din site și urmărit; neanalizat încă înseamnă „în coadă” */
  tracked?: boolean;
  followers?: number | null;
  score?: number | null;
  risk?: number | null;
  unreadAlerts: number;
}

export interface GraphEdgeData {
  source: string;
  target: string;
  weight: number;
  affinity: number;
  penalizing: boolean;
}

type Stylesheet = cytoscape.CytoscapeOptions["style"];
type Positions = Record<string, { x: number; y: number }>;

const POS_KEY = "brand-fit.graph.positions.v1";
const loadPositions = (): Positions => {
  try {
    return JSON.parse(localStorage.getItem(POS_KEY) ?? "{}") as Positions;
  } catch {
    return {};
  }
};
const savePositions = (cy: Core) => {
  const pos: Positions = {};
  cy.nodes().forEach((n) => {
    pos[n.id()] = n.position();
  });
  localStorage.setItem(POS_KEY, JSON.stringify(pos));
};

export const edgeKey = (source: string, target: string) => `${source}-${target}`;

const STYLE = [
  {
    selector: "node",
    style: {
      "background-color": "data(color)",
      width: "data(size)",
      height: "data(size)",
      label: "data(label)",
      "font-size": 10,
      color: "#334155",
      "text-valign": "bottom",
      "text-margin-y": 4,
      "text-wrap": "wrap",
      "text-background-color": "#ffffff",
      "text-background-opacity": 0.75,
      "text-background-padding": "1px",
      "border-width": 1.5,
      "border-color": "#ffffff",
    },
  },
  { selector: "node[?external]", style: { "border-style": "dashed", "border-color": "#9ca3af", color: "#94a3b8" } },
  { selector: "node[?queued]", style: { "border-style": "dotted", "border-width": 3, "border-color": "#0284c7", "background-color": "#e0f2fe", color: "#0369a1" } },
  { selector: "node[?risky]", style: { "border-width": 4, "border-color": "#e11d48" } },
  { selector: "node[?alerts]", style: { "underlay-color": "#f59e0b", "underlay-opacity": 0.35, "underlay-padding": 7, "underlay-shape": "ellipse" } },
  { selector: "node.team", style: { "border-width": 5, "border-color": "#f59e0b" } },
  { selector: "node:selected", style: { "overlay-color": "#0ea5e9", "overlay-opacity": 0.25, "overlay-padding": 6 } },
  { selector: ".faded", style: { opacity: 0.22 } },
  { selector: "edge", style: { width: "data(width)", "line-color": "#94a3b8", "curve-style": "bezier", opacity: 0.75 } },
  { selector: "edge[?affinityOnly]", style: { "line-style": "dashed", "line-dash-pattern": [4, 4], width: 1.5, "line-color": "#cbd5e1" } },
  { selector: "edge[?penalizing]", style: { "line-color": "#e11d48", opacity: 1 } },
  { selector: "edge.team-edge", style: { "line-color": "#f59e0b", opacity: 1 } },
  { selector: "edge:selected", style: { "overlay-color": "#0ea5e9", "overlay-opacity": 0.25, "overlay-padding": 4 } },
  { selector: "edge.flash", style: { "line-color": "#f59e0b", "overlay-color": "#f59e0b", "overlay-opacity": 0.45, "overlay-padding": 7, opacity: 1 } },
] as unknown as Stylesheet;

function nodeData(n: GraphNodeData, hasCampaign: boolean) {
  const size = n.followers ? Math.max(16, Math.min(64, 16 + (Math.log10(n.followers) - 4) * 14)) : 14;
  const color = !n.isAnalyzed ? "#e5e7eb" : hasCampaign ? scoreColor(n.score) : "#64748b";
  const queued = !n.isAnalyzed && !!n.tracked;
  const suffix = n.isAnalyzed ? "" : queued ? "\n(în coadă)" : "\n(neanalizat)";
  const label = `${n.unreadAlerts > 0 ? `⚠${n.unreadAlerts} ` : ""}${n.handle}${suffix}`;
  return {
    id: n.id,
    label,
    color,
    size,
    external: !n.isAnalyzed && !queued,
    queued,
    risky: hasCampaign && (n.risk ?? 0) >= RISK_THRESHOLD,
    alerts: n.unreadAlerts > 0,
  };
}

function edgeData(e: GraphEdgeData) {
  return {
    id: edgeKey(e.source, e.target),
    source: e.source,
    target: e.target,
    weight: e.weight,
    width: 1 + 7 * e.weight,
    affinityOnly: e.weight < 0.1 && e.affinity > 0,
    penalizing: e.penalizing,
  };
}

function flash(edge: EdgeSingular) {
  let n = 0;
  const t = setInterval(() => {
    if (edge.removed()) return clearInterval(t);
    edge.toggleClass("flash");
    if (++n >= 8) {
      clearInterval(t);
      edge.removeClass("flash");
    }
  }, 380);
}

export function GraphView({
  nodes,
  edges,
  hasCampaign,
  selectedNodeId,
  selectedEdgeKey,
  focus,
  highlightIds,
  layoutNonce = 0,
  onNodeClick,
  onEdgeClick,
  onBackgroundClick,
}: {
  nodes: GraphNodeData[];
  edges: GraphEdgeData[];
  hasCampaign: boolean;
  selectedNodeId?: string | null;
  selectedEdgeKey?: string | null;
  /** cerere de centrare pe un nod (de exemplu click în clasament) */
  focus?: { id: string; n: number } | null;
  highlightIds?: Set<string> | null;
  layoutNonce?: number;
  onNodeClick?: (id: string) => void;
  onEdgeClick?: (source: string, target: string) => void;
  onBackgroundClick?: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const prevWeights = useRef<Map<string, number> | null>(null);
  const handlers = useRef({ onNodeClick, onEdgeClick, onBackgroundClick });
  handlers.current = { onNodeClick, onEdgeClick, onBackgroundClick };

  // creare
  useEffect(() => {
    const cy = cytoscape({ container: container.current, style: STYLE, minZoom: 0.2, maxZoom: 3, boxSelectionEnabled: false });
    cy.on("tap", "node", (e) => handlers.current.onNodeClick?.(e.target.id()));
    cy.on("tap", "edge", (e) => handlers.current.onEdgeClick?.(e.target.data("source"), e.target.data("target")));
    cy.on("tap", (e) => {
      if (e.target === cy) handlers.current.onBackgroundClick?.();
    });
    cy.on("dragfree", "node", () => savePositions(cy));
    cyRef.current = cy;
    return () => {
      cy.destroy();
      cyRef.current = null;
    };
  }, []);

  // sincronizarea elementelor
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    const saved = loadPositions();
    const wantNodes = new Set(nodes.map((n) => n.id));
    const wantEdges = new Set(edges.map((e) => edgeKey(e.source, e.target)));
    const unplaced: string[] = [];

    cy.batch(() => {
      cy.edges().forEach((el) => {
        if (!wantEdges.has(el.id())) el.remove();
      });
      cy.nodes().forEach((el) => {
        if (!wantNodes.has(el.id())) el.remove();
      });
      for (const n of nodes) {
        const data = nodeData(n, hasCampaign);
        const el = cy.getElementById(n.id);
        if (el.nonempty()) el.data(data);
        else {
          cy.add({ group: "nodes", data, position: saved[n.id] ?? { x: 0, y: 0 } });
          if (!saved[n.id]) unplaced.push(n.id);
        }
      }
      for (const e of edges) {
        const data = edgeData(e);
        const el = cy.getElementById(data.id);
        if (el.nonempty()) el.data(data);
        else cy.add({ group: "edges", data });
      }
    });

    // noduri noi: layout complet dacă nu avem poziții, altfel lângă un vecin
    const hasAnySaved = nodes.some((n) => !!saved[n.id]);
    if (unplaced.length && !hasAnySaved) {
      const layout = cy.layout({
        name: "cose",
        animate: false,
        randomize: true,
        padding: 40,
        nodeRepulsion: () => 12000,
        idealEdgeLength: (edge: EdgeSingular) => 150 - 90 * (edge.data("weight") ?? 0),
      } as cytoscape.LayoutOptions);
      layout.one("layoutstop", () => {
        cy.fit(undefined, 40);
        savePositions(cy);
      });
      layout.run();
    } else if (unplaced.length) {
      for (const id of unplaced) {
        const node = cy.getElementById(id);
        const anchor = node.neighborhood().nodes().filter((x) => !unplaced.includes(x.id())).first();
        const base = anchor.nonempty() ? (anchor as unknown as cytoscape.NodeSingular).position() : { x: 0, y: 0 };
        node.position({ x: base.x + (Math.random() - 0.5) * 120, y: base.y + (Math.random() - 0.5) * 120 });
      }
      savePositions(cy);
    }

    // prima populare din poziții salvate (revenire pe pagină): încadrează tot graful
    const firstFill = prevWeights.current === null && nodes.length > 0;
    if (firstFill && hasAnySaved) cy.fit(undefined, 40);

    // muchii noi sau întărite: pulsează (momentul live din demo)
    const prev = prevWeights.current;
    if (prev) {
      for (const e of edges) {
        const key = edgeKey(e.source, e.target);
        const before = prev.get(key);
        if (before === undefined || e.weight - before > 0.005) flash(cy.getElementById(key));
      }
    }
    if (nodes.length) prevWeights.current = new Map(edges.map((e) => [edgeKey(e.source, e.target), e.weight]));
  }, [nodes, edges, hasCampaign]);

  // echipa propusă: evidențiere
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.batch(() => {
      cy.elements().removeClass("team team-edge faded");
      if (highlightIds?.size) {
        cy.nodes().forEach((n) => {
          n.addClass(highlightIds.has(n.id()) ? "team" : "faded");
        });
        cy.edges().forEach((e) => {
          const inside = highlightIds.has(e.data("source")) && highlightIds.has(e.data("target"));
          e.addClass(inside ? "team-edge" : "faded");
        });
      }
    });
  }, [highlightIds, nodes, edges]);

  // selecția
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.elements().unselect();
    if (selectedNodeId) cy.getElementById(selectedNodeId).select();
    if (selectedEdgeKey) cy.getElementById(selectedEdgeKey).select();
  }, [selectedNodeId, selectedEdgeKey, nodes, edges]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || !focus) return;
    const node = cy.getElementById(focus.id);
    if (node.nonempty()) cy.animate({ center: { eles: node }, zoom: Math.max(cy.zoom(), 1.1) }, { duration: 400 });
  }, [focus]);

  // „Rearanjează”
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || layoutNonce === 0) return;
    localStorage.removeItem(POS_KEY);
    const layout = cy.layout({
      name: "cose",
      animate: true,
      randomize: true,
      padding: 40,
      nodeRepulsion: () => 12000,
      idealEdgeLength: (edge: EdgeSingular) => 150 - 90 * (edge.data("weight") ?? 0),
    } as cytoscape.LayoutOptions);
    layout.one("layoutstop", () => savePositions(cy));
    layout.run();
  }, [layoutNonce]);

  // Cytoscape forțează position: relative pe containerul lui, deci poziționarea stă pe un div exterior.
  return (
    <div className="absolute inset-0">
      <div ref={container} className="h-full w-full" />
    </div>
  );
}
