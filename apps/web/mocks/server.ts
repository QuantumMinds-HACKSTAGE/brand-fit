// „Serverul” mock: rootValue pentru schema GraphQL reală, plus simularea monitorizării (10-monitorizare.md)
// cu evenimentele subscription-ului monitoringEvents.

import { LAMBDA_BY_SENSITIVITY, ParsedBrief, type Sensitivity } from "@brand-fit/shared";
import { RESERVED, type AlertRow, type CampaignRow, type CriterionRow, type DossierRow, type EdgeRow, type InfluencerRow, type InteractionRow, type RunRow, type ScoreRow, type VideoRow } from "./data";
import { addCustomCriterion, checkNewClip, customCriteriaOf, removeCustomCriterion, runSearch, searchById, type ClipSearchRow, type CustomCriterionRow } from "./clipSearch";
import { isPenalizing, scoreCampaign, scoreOf, scoresOf, teamOf } from "./scoring";
import {
  DAY,
  FLAG_LABELS,
  addEvidence,
  addInteraction,
  confidenceOf,
  criterionById,
  db,
  entryOf,
  influencerById,
  interactionEvidence,
  interactionsBetween,
  norm,
  nowIso,
  recomputeEdge,
  renderText,
  setComputed,
  videoById,
  videosOf,
} from "./store";

// ---------------------------------------------------------------------------
// Bus de evenimente pentru subscription

type Listener = (event: Record<string, unknown>) => void;
const listeners = new Set<Listener>();
export const bus = {
  subscribe(fn: Listener) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
  publish(event: Record<string, unknown>) {
    for (const fn of listeners) fn(event);
  },
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const up = (s: string) => s.toUpperCase();
const handle = (id: number) => influencerById(id)?.handle ?? `#${id}`;

// ---------------------------------------------------------------------------
// Obiecte în forma tipurilor GraphQL (câmpurile cu argumente sunt funcții)

const criterion = (c: CriterionRow) => ({
  id: c.id,
  name: c.name,
  question: c.question,
  type: c.type,
  source: up(c.source),
  defaultWeight: c.default_weight,
  isRisk: c.is_risk,
});

const video = (v: VideoRow): Record<string, unknown> => ({
  id: v.id,
  url: v.url,
  postedAt: v.posted_at,
  caption: v.caption,
  soundTitle: v.sound_title,
  metrics: v.metrics,
  processed: !!v.processed_at,
  influencer: () => influencer(influencerById(v.influencer_id)!),
});

const entry = (e: DossierRow) => ({
  criterion: criterion(criterionById(e.criterion_id)!),
  status: up(e.status),
  summary: e.summary,
  text: renderText(e),
  value: e.value,
  confidence: confidenceOf(e.evidence),
  evidence: e.evidence.flatMap((ev) => {
    const v = videoById(ev.video_id);
    return v ? [{ quote: ev.quote, video: video(v) }] : [];
  }),
  updatedAt: e.updated_at,
});

function influencer(i: InfluencerRow): Record<string, unknown> {
  return {
    id: String(i.id),
    handle: i.handle,
    platform: up(i.platform),
    displayName: i.display_name,
    inRoster: i.in_roster,
    isAnalyzed: i.is_analyzed,
    followers: i.followers,
    metrics: db.metrics.get(i.id) ?? null,
    dossier: () => (i.is_analyzed ? db.criteria.flatMap((c) => entryOf(i.id, c.id) ?? []).map(entry) : []),
    dossierSummary: db.summaries.get(i.id) ?? null,
    neighbors: ({ minWeight }: { minWeight: number }) =>
      db.edges
        .filter((e) => (e.src_id === i.id || e.dst_id === i.id) && (e.weight >= minWeight || e.affinity >= minWeight))
        .sort((a, b) => b.weight - a.weight)
        .map(edge),
    videos: ({ limit }: { limit: number }) => videosOf(i.id).slice(0, limit).map(video),
    alerts: ({ unread }: { unread?: boolean | null }) =>
      db.alerts
        .filter((a) => a.influencer_id === i.id && (unread == null || unread === !a.read_at))
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map(alert),
    score: ({ campaignId }: { campaignId: string }) => {
      const s = scoreOf(Number(campaignId), i.id);
      return s ? scoreResult(s) : null;
    },
    customCriteria: () => customCriteriaOf(i.id).map(customCriterion),
  };
}

const clipSearch = (s: ClipSearchRow) => ({
  id: String(s.id),
  question: s.question,
  status: up(s.status),
  searchedAs: s.searched_as,
  answer: s.answer,
  clipsSearched: s.clips_searched,
  matches: s.matches.flatMap((m) => {
    const v = videoById(m.video_id);
    return v ? [{ quote: m.quote, video: video(v) }] : [];
  }),
  createdAt: s.created_at,
});

const customCriterion = (c: CustomCriterionRow) => ({
  id: String(c.id),
  question: c.question,
  createdAt: c.created_at,
  lastSearch: () => {
    const s = searchById(c.last_search_id);
    return s ? clipSearch(s) : null;
  },
});

const interaction = (x: InteractionRow) => ({
  type: up(x.type),
  source: x.source,
  ts: x.ts,
  evidenceText: x.evidence_text,
  video: video(videoById(x.video_id)!),
});

const edge = (e: EdgeRow) => ({
  source: () => influencer(influencerById(e.src_id)!),
  target: () => influencer(influencerById(e.dst_id)!),
  weight: e.weight,
  affinity: e.affinity,
  breakdown: e.breakdown,
  penalizing: ({ campaignId }: { campaignId: string }) => isPenalizing(Number(campaignId), e.src_id, e.dst_id),
  interactions: () => interactionsBetween(e.src_id, e.dst_id).map(interaction),
});

const graphEdge = (e: EdgeRow, campaignId: number | null) => ({
  source: String(e.src_id),
  target: String(e.dst_id),
  weight: e.weight,
  affinity: e.affinity,
  penalizing: campaignId ? isPenalizing(campaignId, e.src_id, e.dst_id) : false,
});

const scoreResult = (s: ScoreRow) => ({
  influencer: () => influencer(influencerById(s.influencer_id)!),
  fit: s.fit,
  risk: s.risk,
  penalty: s.penalty,
  score: s.score,
  unverified: s.unverified,
  explanation: s.explanation,
});

const campaign = (c: CampaignRow) => ({
  id: String(c.id),
  name: c.name,
  brief: c.brief,
  parsed: c.parsed,
  lambda: c.lambda,
  active: c.active,
  createdAt: c.created_at,
  scores: ({ limit }: { limit: number }) => scoresOf(c.id).slice(0, limit).map(scoreResult),
  team: ({ k }: { k: number }) => {
    const t = teamOf(c.id, k);
    return t && { members: t.members.map(scoreResult), internalEdges: t.internal.map((e) => graphEdge(e, c.id)), objective: t.objective };
  },
});

const run = (r: RunRow) => ({
  id: String(r.id),
  trigger: up(r.trigger),
  status: up(r.status),
  startedAt: r.started_at,
  finishedAt: r.finished_at,
  accountsChecked: r.accounts_checked,
  newVideos: r.new_videos,
  alertsCreated: r.alerts_created,
  reportMd: r.report_md,
  errors: r.errors,
});

function alert(a: AlertRow): Record<string, unknown> {
  return {
    id: String(a.id),
    run: () => {
      const r = db.runs.find((x) => x.id === a.run_id);
      return r ? run(r) : null;
    },
    influencer: () => influencer(influencerById(a.influencer_id)!),
    campaign: () => {
      const c = db.campaigns.find((x) => x.id === a.campaign_id);
      return c ? campaign(c) : null;
    },
    type: a.type,
    severity: up(a.severity),
    title: a.title,
    details: a.details,
    videos: () => a.video_ids.flatMap((id) => videoById(id) ?? []).map(video),
    createdAt: a.created_at,
    readAt: a.read_at,
  };
}

// ---------------------------------------------------------------------------
// Procesarea unui clip (pipeline-ul din plan-graf: dosar → interacțiuni → muchii)

interface Processed {
  influencerId: number;
  videoId: string;
  dossierChanges: { criterion_id: string; action: "add" | "reinforce"; item: string; quote: string; summary: string | null }[];
  newInteractions: InteractionRow[];
  edgeChanges: { source: number; target: number; before: number; after: number }[];
  newFlags: string[];
  customHits: { criterionId: number; question: string; quote: string }[];
}

function processOne(videoId: string): Processed {
  const v = videoById(videoId);
  if (!v) throw new Error(`Clipul ${videoId} nu există.`);
  if (v.processed_at) throw new Error(`Clipul ${videoId} a fost deja procesat.`);
  const infId = v.influencer_id;
  const script = RESERVED[infId] ?? {
    dossier: [{ criterion_id: "nisa_teme", item: "lifestyle", quote: "descrierea clipului" }],
    interactions: [],
  };
  v.processed_at = nowIso();
  const out: Processed = { influencerId: infId, videoId, dossierChanges: [], newInteractions: [], edgeChanges: [], newFlags: [], customHits: [] };

  for (const d of script.dossier) {
    const prior = entryOf(infId, d.criterion_id)?.evidence.filter((e) => e.item === d.item) ?? [];
    const recentPrior = prior.some((e) => Date.now() - Date.parse(e.posted_at) <= 90 * DAY);
    const e = addEvidence(infId, d.criterion_id, d.item, d.quote, v);
    out.dossierChanges.push({ criterion_id: d.criterion_id, action: prior.length ? "reinforce" : "add", item: d.item, quote: d.quote, summary: e.summary });
    if (d.criterion_id === "brand_safety" && !recentPrior) out.newFlags.push(d.item);
  }
  for (const x of script.interactions) {
    out.newInteractions.push(
      addInteraction({
        video_id: v.id,
        src_id: infId,
        dst_id: x.dst_id,
        type: x.type,
        source: "llm",
        ts: v.posted_at,
        evidence_text: x.evidence || interactionEvidence(x.type, handle(x.dst_id)),
      }),
    );
    out.edgeChanges.push(recomputeEdge(infId, x.dst_id));
  }
  setComputed(infId);
  out.customHits = checkNewClip(infId, v.id).map((h) => ({ criterionId: h.criterion.id, question: h.criterion.question, quote: h.quote }));
  if (out.newFlags.length) {
    const labels = out.newFlags.map((f) => FLAG_LABELS[f] ?? f).join(", ");
    db.summaries.set(infId, `${db.summaries.get(infId) ?? ""} Cel mai recent clip conține un semnal nou de brand safety: ${labels}.`.trim());
  }
  return out;
}

type ScoreChange = { campaignId: number; influencerId: number; before: number; after: number };

function rescoreActive(): ScoreChange[] {
  const changes: ScoreChange[] = [];
  for (const c of db.campaigns.filter((x) => x.active)) {
    const before = new Map(scoresOf(c.id).map((s) => [s.influencer_id, s.score]));
    for (const s of scoreCampaign(c)) {
      const b = before.get(s.influencer_id);
      if (b !== undefined && Math.abs(b - s.score) >= 0.005) changes.push({ campaignId: c.id, influencerId: s.influencer_id, before: b, after: s.score });
    }
  }
  return changes;
}

const scoreChangeEvent = (ch: ScoreChange) => ({
  __typename: "ScoreChange",
  campaignId: String(ch.campaignId),
  influencerId: String(ch.influencerId),
  before: ch.before,
  after: ch.after,
});

function makeAlert(a: Omit<AlertRow, "id" | "created_at" | "read_at">): AlertRow {
  const row: AlertRow = { ...a, id: db.seq.alert++, created_at: nowIso(), read_at: null };
  db.alerts.push(row);
  return row;
}

function maxRisk(influencerId: number) {
  return Math.max(0, ...db.campaigns.filter((c) => c.active).map((c) => scoreOf(c.id, influencerId)?.risk ?? 0));
}

/** Regulile de alertă din 10-monitorizare.md, aplicate pe ce a schimbat rularea. */
function alertsFor(r: RunRow, processed: Processed[], changes: ScoreChange[]) {
  const out: AlertRow[] = [];
  for (const p of processed) {
    for (const f of p.newFlags) {
      out.push(
        makeAlert({
          run_id: r.id,
          influencer_id: p.influencerId,
          campaign_id: null,
          type: "brand_safety_nou",
          severity: "mare",
          title: `Semnal nou de brand safety la ${handle(p.influencerId)}: ${FLAG_LABELS[f] ?? f}`,
          details: { flag: f, criterion_ids: ["brand_safety"] },
          video_ids: [p.videoId],
        }),
      );
    }
    for (const h of p.customHits) {
      out.push(
        makeAlert({
          run_id: r.id,
          influencer_id: p.influencerId,
          campaign_id: null,
          type: "criteriu_custom",
          severity: "medie",
          title: `Criteriu urmărit găsit la ${handle(p.influencerId)}: „${h.question}”`,
          details: { custom_criterion_id: h.criterionId, question: h.question, quote: h.quote, criterion_ids: [] },
          video_ids: [p.videoId],
        }),
      );
    }
    for (const ec of p.edgeChanges) {
      const other = ec.source === p.influencerId ? ec.target : ec.source;
      if (ec.after < 0.2 || ec.after - ec.before < 0.01 || maxRisk(other) < 0.3) continue;
      out.push(
        makeAlert({
          run_id: r.id,
          influencer_id: p.influencerId,
          campaign_id: null,
          type: "asociere_riscanta",
          severity: "medie",
          title: `Asociere întărită cu ${handle(other)}: ${ec.before.toFixed(2)} → ${ec.after.toFixed(2)}`,
          details: { before: ec.before, after: ec.after, neighbor_id: other, criterion_ids: [] },
          video_ids: [p.videoId],
        }),
      );
    }
  }
  for (const ch of changes) {
    const drop = ch.before - ch.after;
    if (!(drop >= 0.1 || (ch.after < 0.5 && ch.before >= 0.5))) continue;
    const c = db.campaigns.find((x) => x.id === ch.campaignId)!;
    out.push(
      makeAlert({
        run_id: r.id,
        influencer_id: ch.influencerId,
        campaign_id: ch.campaignId,
        type: "scadere_scor",
        severity: "medie",
        title: `Scorul lui ${handle(ch.influencerId)} pentru „${c.name}” a scăzut: ${ch.before.toFixed(2)} → ${ch.after.toFixed(2)}`,
        details: { before: ch.before, after: ch.after, criterion_ids: [] },
        video_ids: processed.filter((p) => p.influencerId === ch.influencerId).map((p) => p.videoId),
      }),
    );
  }
  return out;
}

function report(r: RunRow, changes: ScoreChange[], alerts: AlertRow[]) {
  const camp = (id: number) => db.campaigns.find((c) => c.id === id)?.name ?? `#${id}`;
  const sec = (title: string, lines: string[]) => `## ${title}\n\n${lines.length ? lines.map((l) => `- ${l}`).join("\n") : "Nicio schimbare săptămâna aceasta."}`;
  const scoreLines = changes
    .filter((c) => Math.abs(c.after - c.before) >= 0.02)
    .map((c) => `**${camp(c.campaignId)}**: ${handle(c.influencerId)} ${c.before.toFixed(2)} → ${c.after.toFixed(2)} (1 clip nou)`);
  const alertLines = alerts.filter((a) => a.severity !== "informativ").map((a) => `${a.title} (${a.video_ids.length} clipuri)`);
  return [
    `# Raport de monitorizare, rularea #${r.id}`,
    `${r.accounts_checked} conturi verificate, ${r.new_videos} clipuri noi, ${alerts.length} alerte.`,
    sec("Campanii active", scoreLines),
    sec("De verificat", alertLines),
    sec("Creșteri notabile", []),
  ].join("\n\n");
}

function startRun(trigger: RunRow["trigger"], ids: number[]) {
  const r: RunRow = {
    id: db.seq.run++,
    trigger,
    status: "running",
    started_at: nowIso(),
    finished_at: null,
    accounts_checked: 0,
    new_videos: 0,
    alerts_created: 0,
    report_md: null,
    errors: [],
  };
  db.runs.push(r);
  void (async () => {
    await sleep(300);
    bus.publish({ __typename: "RunStarted", run: run(r), accountsTotal: ids.length });
    const processed: Processed[] = [];
    for (const id of ids) {
      await sleep(trigger === "manual_one" ? 600 : 280);
      // clipurile noi, în ordine cronologică
      for (const v of videosOf(id).filter((x) => !x.processed_at).reverse()) {
        processed.push(processOne(v.id));
        r.new_videos++;
      }
      r.accounts_checked++;
      bus.publish({ __typename: "RunProgress", runId: String(r.id), accountsChecked: r.accounts_checked, newVideos: r.new_videos });
    }
    const changes = rescoreActive();
    for (const ch of changes) bus.publish(scoreChangeEvent(ch));
    const created = alertsFor(r, processed, changes);
    for (const a of created) {
      await sleep(700);
      r.alerts_created++;
      bus.publish({ __typename: "AlertCreated", alert: alert(a) });
    }
    r.report_md = report(r, changes, created);
    r.status = "done";
    r.finished_at = nowIso();
    await sleep(300);
    bus.publish({ __typename: "RunFinished", run: run(r) });
  })();
  return r;
}

// ---------------------------------------------------------------------------
// Parsarea brief-ului (în API o face LLM-ul după prompts/parsare-brief.md; aici, euristic)

const KNOWN_BRANDS = ["Red Bull", "Monster", "Superbet", "Betano", "Nike", "Sephora", "Absolut", "Logitech", "Glovo", "Decathlon", "Razer", "Lidl", "Booking"];

function fakeParse(name: string, brief: string): ParsedBrief {
  const b = norm(brief);
  const sensitivity: Sensitivity = /(copii|familie|familii|educati|banc|financ|sanatate)/.test(b)
    ? "mare"
    : /(energizant|gaming|bere|festival)/.test(b)
      ? "mica"
      : "medie";
  const themes = ["lifestyle", "sport", "gaming", "fashion", "beauty", "muzica", "familie", "educatie", "travel", "umor", "tech", "fitness"].filter((t) => b.includes(t));
  const required: ParsedBrief["required"] = [{ criterion_id: "nisa_teme", desired: themes.join(", ") || "lifestyle", weight: 1 }];
  const tone = ["energic", "umor", "cald", "calm"].filter((t) => b.includes(t));
  if (tone.length || b.includes("vulgar")) required.push({ criterion_id: "ton_limbaj", desired: [...tone, ...(b.includes("vulgar") ? ["fără limbaj vulgar"] : [])].join(", "), weight: 0.6 });
  const flags = [
    ["alcool", "alcool"],
    ["pariuri", "pariuri"],
    ["violen", "violență"],
    ["politic", "conținut politic"],
    ["controvers", "controversă"],
  ].filter(([k]) => b.includes(k));
  const excluded: ParsedBrief["excluded"] = [];
  if (flags.length) excluded.push({ criterion_id: "brand_safety", condition: flags.map(([, l]) => l).join(", "), severity: sensitivity === "mare" ? 1 : 0.8, hard: false });
  const brands = KNOWN_BRANDS.filter((x) => b.includes(norm(x)));
  if (brands.length) excluded.push({ criterion_id: "colaborari_comerciale", condition: `promovează ${brands.join(" sau ")} în ultimele 90 de zile`, severity: 1, hard: true });
  const age = /(\d{2})\s*[–-]\s*(\d{2})/.exec(brief);
  return {
    campaign_name: name,
    brand: null,
    audience: { age_range: age ? `${age[1]}-${age[2]}` : null, countries: ["RO"], language: "ro" },
    required,
    excluded,
    sensitivity,
    lambda: LAMBDA_BY_SENSITIVITY[sensitivity],
  };
}

// ---------------------------------------------------------------------------
// rootValue: Query + Mutation

const campaignOrThrow = (id: string) => {
  const c = db.campaigns.find((x) => x.id === Number(id));
  if (!c) throw new Error(`Campania ${id} nu există.`);
  return c;
};

export const rootValue = {
  // Query
  criteria: () => db.criteria.map(criterion),
  influencers: ({ inRoster }: { inRoster?: boolean | null }) =>
    db.influencers.filter((i) => inRoster == null || i.in_roster === inRoster).map(influencer),
  influencer: ({ id }: { id: string }) => {
    const i = influencerById(Number(id));
    return i ? influencer(i) : null;
  },
  graph: ({ minWeight, campaignId }: { minWeight: number; campaignId?: string | null }) => {
    const cid = campaignId ? Number(campaignId) : null;
    const edges = db.edges.filter((e) => e.weight >= minWeight || e.affinity >= minWeight);
    const ids = new Set(edges.flatMap((e) => [e.src_id, e.dst_id]));
    const nodes = db.influencers
      .filter((i) => i.is_analyzed || ids.has(i.id))
      .map((i) => {
        const s = cid ? scoreOf(cid, i.id) : null;
        return {
          id: String(i.id),
          handle: i.handle,
          platform: up(i.platform),
          inRoster: i.in_roster,
          isAnalyzed: i.is_analyzed,
          followers: i.followers,
          score: s?.score ?? null,
          risk: s?.risk ?? null,
          unreadAlerts: db.alerts.filter((a) => a.influencer_id === i.id && !a.read_at).length,
        };
      });
    return { nodes, edges: edges.map((e) => graphEdge(e, cid)) };
  },
  edge: ({ source, target }: { source: string; target: string }) => {
    const [a, b] = [Number(source), Number(target)];
    const e = db.edges.find((x) => (x.src_id === Math.min(a, b) && x.dst_id === Math.max(a, b)));
    return e ? edge(e) : null;
  },
  campaigns: ({ active }: { active?: boolean | null }) =>
    db.campaigns
      .filter((c) => active == null || c.active === active)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(campaign),
  campaign: ({ id }: { id: string }) => {
    const c = db.campaigns.find((x) => x.id === Number(id));
    return c ? campaign(c) : null;
  },
  monitoringRuns: ({ limit }: { limit: number }) =>
    [...db.runs].sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, limit).map(run),
  monitoringRun: ({ id }: { id: string }) => {
    const r = db.runs.find((x) => x.id === Number(id));
    return r ? run(r) : null;
  },
  alerts: ({ unread, campaignId, limit }: { unread?: boolean | null; campaignId?: string | null; limit: number }) =>
    db.alerts
      .filter((a) => (unread == null || unread === !a.read_at) && (!campaignId || a.campaign_id === Number(campaignId)))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit)
      .map(alert),

  // Mutation
  updateCriterion: ({ id, input }: { id: string; input: { name: string; question: string; type: string; source: string; defaultWeight: number; isRisk: boolean } }) => {
    const c = criterionById(id);
    if (!c) throw new Error(`Criteriul ${id} nu există.`);
    Object.assign(c, {
      name: input.name,
      question: input.question,
      type: input.type,
      source: input.source.toLowerCase(),
      default_weight: input.defaultWeight,
      is_risk: input.isRisk,
    });
    return criterion(c);
  },
  createCampaign: async ({ name, brief }: { name: string; brief: string }) => {
    await sleep(1400);
    const parsed = fakeParse(name, brief);
    const c: CampaignRow = { id: db.seq.campaign++, name, brief, parsed, lambda: parsed.lambda, active: true, created_at: nowIso() };
    db.campaigns.push(c);
    scoreCampaign(c);
    return campaign(c);
  },
  updateCampaignParsed: ({ id, parsed }: { id: string; parsed: unknown }) => {
    const c = campaignOrThrow(id);
    const r = ParsedBrief.safeParse(parsed);
    if (!r.success) throw new Error(`ParsedBrief invalid: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    c.parsed = r.data;
    c.lambda = r.data.lambda;
    return campaign(c);
  },
  setCampaignActive: ({ id, active }: { id: string; active: boolean }) => {
    const c = campaignOrThrow(id);
    c.active = active;
    return campaign(c);
  },
  scoreCampaign: async ({ id }: { id: string }) => {
    await sleep(900);
    return scoreCampaign(campaignOrThrow(id)).map(scoreResult);
  },
  processVideo: async ({ id }: { id: string }) => {
    await sleep(1200);
    const p = processOne(id);
    const changes = rescoreActive();
    for (const ch of changes) bus.publish(scoreChangeEvent(ch));
    return {
      dossierChanges: p.dossierChanges,
      newInteractions: p.newInteractions.map(interaction),
      edgeChanges: p.edgeChanges,
      scoreChanges: changes.map(scoreChangeEvent),
    };
  },
  refreshInfluencer: ({ id }: { id: string }) => {
    const i = influencerById(Number(id));
    if (!i?.is_analyzed) throw new Error("Doar influencerii analizați pot fi actualizați.");
    return run(startRun("manual_one", [i.id]));
  },
  runMonitoring: () => {
    if (db.runs.some((r) => r.status === "running")) throw new Error("O rulare de monitorizare este deja în desfășurare.");
    return run(startRun("manual_all", db.influencers.filter((i) => i.is_analyzed).map((i) => i.id)));
  },
  markAlertRead: ({ id }: { id: string }) => {
    const a = db.alerts.find((x) => x.id === Number(id));
    if (!a) throw new Error(`Alerta ${id} nu există.`);
    a.read_at ??= nowIso();
    return alert(a);
  },
  searchClips: async ({ influencerId, question }: { influencerId: string; question: string }) => {
    await sleep(900);
    return clipSearch(runSearch(Number(influencerId), question));
  },
  addCustomCriterion: async ({ influencerId, question }: { influencerId: string; question: string }) => {
    await sleep(900);
    return customCriterion(addCustomCriterion(Number(influencerId), question));
  },
  removeCustomCriterion: ({ id }: { id: string }) => removeCustomCriterion(Number(id)),
};

// ---------------------------------------------------------------------------
// Starea inițială: scoruri, o rulare săptămânală anterioară și alertele ei

for (const c of db.campaigns) scoreCampaign(c);

(() => {
  const monday = new Date();
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  monday.setUTCHours(4, 0, 0, 0);
  const r: RunRow = {
    id: db.seq.run++,
    trigger: "schedule",
    status: "done",
    started_at: monday.toISOString(),
    finished_at: new Date(monday.getTime() + 41 * 60_000).toISOString(),
    accounts_checked: 14,
    new_videos: 23,
    alerts_created: 3,
    report_md: "",
    errors: [],
  };
  db.runs.push(r);
  const redBull = entryOf(7, "colaborari_comerciale")?.evidence.filter((e) => e.item === "Red Bull").map((e) => e.video_id) ?? [];
  const at = (min: number) => new Date(monday.getTime() + min * 60_000).toISOString();
  db.alerts.push(
    {
      id: db.seq.alert++, run_id: r.id, influencer_id: 7, campaign_id: 1, type: "concurent_promovat", severity: "mare",
      title: "mock.geo promovează Red Bull, exclus în „Lansare băutură energizantă iarnă”",
      details: { brand: "Red Bull", criterion_ids: ["colaborari_comerciale"] }, video_ids: redBull, created_at: at(30), read_at: null,
    },
    {
      id: db.seq.alert++, run_id: r.id, influencer_id: 11, campaign_id: null, type: "anomalie_engagement", severity: "medie",
      title: "Anomalii de engagement la mock.nicu: 0.35 → 0.62",
      details: { before: 0.35, after: 0.62, criterion_ids: ["autenticitate"] }, video_ids: videosOf(11).slice(0, 2).map((v) => v.id), created_at: at(35), read_at: at(300),
    },
    {
      id: db.seq.alert++, run_id: r.id, influencer_id: 8, campaign_id: null, type: "crestere_rapida", severity: "informativ",
      title: "mock.ioana: views mediane +48% față de săptămâna trecută",
      details: { metric: "median_views", before: 48_000, after: 71_000, criterion_ids: ["crestere"] }, video_ids: [], created_at: at(38), read_at: null,
    },
  );
  r.report_md = [
    `# Raport de monitorizare, rularea #${r.id}`,
    "14 conturi verificate, 23 de clipuri noi, 3 alerte.",
    "## Campanii active\n\n- **Lansare băutură energizantă iarnă**: mock.geo are scor 0, pentru că promovează Red Bull (3 clipuri), exclus explicit în brief.",
    "## De verificat\n\n- mock.geo promovează Red Bull (3 clipuri)\n- Anomalii de engagement la mock.nicu, scor 0.62 (2 clipuri)",
    "## Creșteri notabile\n\n- mock.ioana: views mediane de la 48K la 71K (+48%).",
  ].join("\n\n");
})();
