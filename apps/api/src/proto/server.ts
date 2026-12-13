// rootValue pentru schema GraphQL reală, pe datele reale din snapshot (portat din apps/web/mocks/server.ts),
// plus monitorizarea și evenimentele subscription-ului monitoringEvents.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LAMBDA_BY_SENSITIVITY, ParsedBrief, type Sensitivity } from "@brand-fit/shared";
import { parseBrief } from "./brief";
import { computeFits, creatorCard } from "./fit";
import { LLM_ANY, ask, modelFor } from "./llm";
import { DATA_DIR } from "./paths";
import { type AlertRow, type CampaignRow, type CriterionRow, type DossierRow, type EdgeRow, type InfluencerRow, type InteractionRow, type RunRow, type ScoreRow, type VideoRow } from "./data";
import {
  BACKGROUND_FLAGS,
  addCustomCriterion,
  backgroundCheckedAt,
  backgroundOf,
  checkNewClip,
  clipMatchesCondition,
  conditionMatches,
  customCriteriaOf,
  planOf,
  removeCustomCriterion,
  runSearchAsync,
  searchById,
  searchDb,
  verifyBackground,
  verifyCandidates,
  verifyCondition,
  type ClipSearchRow,
  type ConditionOpts,
  type CustomCriterionRow,
} from "./clipSearch";
import { clipFields, influencerFields, orderedVideos, setLegalName } from "./clips";
import { collectionOf, pressCreators, startCollection } from "./press";
import { PSEUDO_CRITERIA, isPenalizing, nicheCandidates, scoreCampaign, scoreOf, scoresOf, teamOf } from "./scoring";
import {
  COMPUTED_IDS,
  DAY,
  EXCLUDED,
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
  processedCount,
  profileOf,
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
  ...clipFields(v),
});

const entry = (e: DossierRow) => ({
  criterion: criterion(criterionById(e.criterion_id)!),
  status: up(e.status),
  summary: e.summary,
  text: renderText(e),
  value: e.value,
  // criteriile calculate: min(1, clipuri / 20), salvat la calcul; restul se recalculează la citire (decay pe vechime)
  confidence: COMPUTED_IDS.has(e.criterion_id) ? e.confidence : confidenceOf(e.evidence),
  evidence: e.evidence.flatMap((ev) => {
    const v = videoById(ev.video_id);
    return v ? [{ quote: ev.quote, item: ev.item, evidenceType: ev.evidence_type ? up(ev.evidence_type) : null, video: video(v) }] : [];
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
    tracked: i.tracked,
    watchBrief: i.watch_brief,
    addedAt: i.added_at,
    videoCount: () => videosOf(i.id).length,
    processedCount: () => processedCount(i.id),
    followers: i.followers,
    metrics: db.metrics.get(i.id) ?? null,
    dossier: () => (i.is_analyzed ? db.criteria.flatMap((c) => entryOf(i.id, c.id) ?? []).map(entry) : []),
    profile: () =>
      i.is_analyzed
        ? profileOf(i.id).map((s) => ({ theme: s.theme, text: s.text, videos: s.video_ids.flatMap((id) => videoById(id) ?? []).map(video) }))
        : [],
    dossierSummary: () => (i.is_analyzed ? profileOf(i.id).map((s) => s.text).join(" ") || null : null),
    neighbors: ({ minWeight }: { minWeight: number }) =>
      db.edges
        .filter((e) => (e.src_id === i.id || e.dst_id === i.id) && (e.weight >= minWeight || e.affinity >= minWeight))
        .sort((a, b) => b.weight - a.weight)
        .map(edge),
    videos: ({ limit, offset, order, category }: { limit: number; offset: number; order: "RECENT" | "CONTROVERSY"; category?: string | null }) =>
      orderedVideos(i.id, order, limit, offset, category).map(video),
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
    backgroundCheck: () => backgroundCheck(i.id),
    ...influencerFields(i, video),
  };
}

function backgroundCheck(influencerId: number) {
  const b = backgroundOf(influencerId);
  return {
    status: up(b.status),
    checkedAt: b.checked_at,
    clipsSearched: b.clips_searched,
    summary: b.summary,
    items: b.items.map((it) => ({
      key: it.key,
      label: it.label,
      source: it.source,
      confidence: it.confidence,
      search: it.search ? { ...clipSearch(it.search), id: `${influencerId}-${it.key}` } : null,
    })),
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
    return v ? [{ quote: m.quote, evidenceType: up(m.evidence_type), video: video(v) }] : [];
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
  status: up(c.status ?? "ready"),
  progress: c.progress ?? null,
  summary: c.summary ?? null,
  error: c.error ?? null,
  scores: ({ limit }: { limit: number }) => scoresOf(c.id).slice(0, limit).map(scoreResult),
  team: ({ k }: { k?: number | null }) => {
    const t = teamOf(c.id, teamSize(c, k));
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
  dossierChanges: { criterion_id: string; action: "add" | "reinforce"; item: string; quote: string; evidence_type: string; summary: string | null }[];
  newInteractions: InteractionRow[];
  edgeChanges: { source: number; target: number; before: number; after: number }[];
  /** conditie_exclusa (10): o condiție a unei campanii active, fără potriviri în ultimele 90 de zile înainte de clip */
  conditionHits: { campaignId: number; condition: string; quote: string; evidence_type: string }[];
  customHits: { criterionId: number; question: string; quote: string }[];
}

/** Condițiile campaniilor active fără potrivire recentă la influencer, înainte de procesarea clipului. */
function quietConditions(influencerId: number) {
  const out: { campaignId: number; condition: string; opts: ConditionOpts }[] = [];
  for (const c of db.campaigns.filter((x) => x.active)) {
    for (const ex of c.parsed.excluded) {
      if (ex.criterion_id) continue;
      const opts: ConditionOpts = { flagKey: ex.flag_key ?? null, brands: ex.brands ?? [] };
      const recent = conditionMatches(influencerId, ex.condition, opts).matches.some((m) => Date.now() - Date.parse(m.posted_at) <= 90 * DAY);
      if (!recent) out.push({ campaignId: c.id, condition: ex.condition, opts });
    }
  }
  return out;
}

function processOne(videoId: string): Processed {
  const v = videoById(videoId);
  if (!v) throw new Error(`Clipul ${videoId} nu există.`);
  if (v.processed_at) throw new Error(`Clipul ${videoId} a fost deja procesat.`);
  const infId = v.influencer_id;
  // pe date reale nu inventăm dovezi: un clip nou intră în căutări și în condiții; dosarul îl completează buildDossiers.ts
  const script = {
    dossier: [] as { criterion_id: string; item: string; quote: string; evidence_type: "mentiune_explicita" }[],
    interactions: [] as { dst_id: number; type: InteractionRow["type"]; evidence: string }[],
  };
  const quiet = quietConditions(infId);
  v.processed_at = nowIso();
  const out: Processed = { influencerId: infId, videoId, dossierChanges: [], newInteractions: [], edgeChanges: [], conditionHits: [], customHits: [] };

  for (const d of script.dossier) {
    const prior = entryOf(infId, d.criterion_id)?.evidence.filter((e) => e.item === d.item) ?? [];
    const e = addEvidence(infId, d.criterion_id, d.item, d.quote, v, d.evidence_type);
    out.dossierChanges.push({ criterion_id: d.criterion_id, action: prior.length ? "reinforce" : "add", item: d.item, quote: d.quote, evidence_type: d.evidence_type, summary: e.summary });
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
  backgroundCheckedAt.set(infId, nowIso());
  out.customHits = checkNewClip(infId, v.id).map((h) => ({ criterionId: h.criterion.id, question: h.criterion.question, quote: h.quote }));
  for (const q of quiet) {
    const m = clipMatchesCondition(v.id, q.condition, q.opts);
    if (m) out.conditionHits.push({ campaignId: q.campaignId, condition: q.condition, quote: m.quote, evidence_type: m.evidence_type });
  }
  return out;
}

type ScoreChange = { campaignId: number; influencerId: number; before: number; after: number };

function rescoreActive(): ScoreChange[] {
  const changes: ScoreChange[] = [];
  // o campanie în analiză își face singură scorul la sfârșitul analizei
  for (const c of db.campaigns.filter((x) => x.active && x.status !== "analyzing")) {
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
    for (const h of p.conditionHits) {
      const c = db.campaigns.find((x) => x.id === h.campaignId)!;
      out.push(
        makeAlert({
          run_id: r.id,
          influencer_id: p.influencerId,
          campaign_id: h.campaignId,
          type: "conditie_exclusa",
          severity: "mare",
          title: `${handle(p.influencerId)}: „${h.condition}”, exclus în „${c.name}”`,
          details: { condition: h.condition, quote: h.quote, evidence_type: h.evidence_type, criterion_ids: [] },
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
// Parsarea brief-ului fără model (PROTO_LLM=off sau modelul a eșuat): euristic, pe cuvinte și sinonime

const KNOWN_BRANDS = ["Red Bull", "Monster", "Superbet", "Betano", "Nike", "Sephora", "Absolut", "Logitech", "Glovo", "Decathlon", "Razer", "Lidl", "Kaufland", "Booking", "CeraVe", "La Roche-Posay"];

/** Temele, cu sinonimele RO/EN după care le recunoaștem în brief (forma normalizată, fără diacritice). */
const THEMES: [string, string[]][] = [
  ["modă", ["fashion", "moda", "haine", "vestimentar", "streetwear", "outfit", "designer", "imbracaminte", "stil vestimentar"]],
  ["frumusețe", ["beauty", "frumusete", "machiaj", "makeup", "cosmetic"]],
  ["skincare", ["skincare", "ingrijire", "piele", "dermato"]],
  ["gaming", ["gaming", "gamer", "jocuri video", "esports", "streaming"]],
  ["tehnologie", ["tech", "tehnologie", "gadget", "periferice", "telefoane", "laptop"]],
  ["muzică", ["muzica", "piesa", "artist", "concert"]],
  ["dans", ["dans", "coregrafi"]],
  ["sport", ["sport", "fotbal", "alergare"]],
  ["fitness", ["fitness", "sala", "antrenament", "gym"]],
  ["mâncare", ["food", "mancare", "gatit", "retete", "restaurant", "gustari", "snack", "culinar", "cooking", "recipe"]],
  ["auto", ["auto-moto", " auto ", "dealer auto", "masini", "masina", "autoturism", "cars", "tuning"]],
  ["călătorii", ["travel", "calatori", "vacanta"]],
  ["umor", ["umor", "comedie", "skit", "amuzant"]],
  ["familie", ["familie", "parinti", "copii", "mamici"]],
  ["educație", ["educati", "invatare", "scoala"]],
  ["lifestyle", ["lifestyle", "viata de zi cu zi", "vlog"]],
];

/** Excluderile care sunt exact un semnal standard (BACKGROUND_FLAGS): cuvintele după care le recunoaștem și condiția scrisă. */
const FLAG_TOPICS: [RegExp, string, string][] = [
  [/alcool|bauturi alcoolice|bere\b/, "alcool", "alcool"],
  [/pariuri|cazino|casino|jocuri de noroc/, "pariuri", "pariuri sau cazinouri"],
  [/tutun|vape|tigar/, "tutun_vape", "tutun sau vape"],
  [/droguri/, "droguri", "droguri"],
  [/violen/, "violenta", "violență"],
  [/continut sexual|sexual explicit/, "continut_sexual", "conținut sexual explicit"],
  [/politic/, "continut_politic", "conținut politic"],
  [/controvers|scandal/, "controversa", "controverse sau scandaluri"],
  [/gesturi obscene/, "gest_obscen", "gesturi obscene"],
];

const CAP = /^\p{Lu}[\p{L}\p{N}'’&.-]*(?:\s+\p{Lu}[\p{L}\p{N}'’&.-]*)*/u;

/** Mărcile scrise cu majusculă după „promovat/promovează/promovării” (ex. „promovat CeraVe sau La Roche-Posay”), întregi. */
function promotedBrands(brief: string): string[] {
  const out: string[] = [];
  for (const m of brief.matchAll(/promov\p{L}*\s+([^.;:!?\n]{1,160})/giu)) {
    const tail = m[1].split(/\s+(?:în|in)\s+ultim/i)[0];
    for (const part of tail.split(/,|\s+(?:sau|și|si|ori|nici)\s+/i)) {
      const b = CAP.exec(part.trim().replace(/^(?:pe|de|cu)\s+/i, ""))?.[0];
      if (b) out.push(b.replace(/[.-]+$/, ""));
    }
  }
  for (const k of KNOWN_BRANDS) if (norm(brief).includes(norm(k))) out.push(k);
  const seen = new Set<string>();
  return out.filter((b) => !seen.has(norm(b)) && seen.add(norm(b)));
}

/** Propoziția din brief care spune ce se caută („Căutăm...”, „looking for...”), altfel prima. */
function wantedSentence(brief: string) {
  const sents = brief.split(/(?<=[.!?\n])\s+/).map((x) => x.trim()).filter(Boolean);
  return (sents.find((x) => /(caut|cream|vrem|looking for|we want|seeking)/.test(norm(x))) ?? sents[0] ?? "").slice(0, 200);
}

function fakeParse(name: string, brief: string): ParsedBrief {
  const b = norm(brief);
  const sensitivity: Sensitivity = /(copii|familie|familii|educati|banc|financ|sanatate)/.test(b)
    ? "mare"
    : /(energizant|gaming|bere|festival)/.test(b)
      ? "mica"
      : "medie";
  const themes = THEMES.filter(([, syn]) => syn.some((w) => b.includes(w))).map(([t]) => t);
  // „desired” păstrează și sinonimele găsite, ca potrivirea pe cuvinte (fără model) să le aibă la îndemână
  const said = THEMES.flatMap(([, syn]) => syn.filter((w) => b.includes(w) && !/\s/.test(w)));
  const required: ParsedBrief["required"] = [
    // fără nicio temă recunoscută rămâne propoziția din brief cu ce se caută, nu o nișă inventată („lifestyle”)
    { criterion_id: "nisa_teme", desired: [...new Set([...themes, ...said])].join(", ") || wantedSentence(brief), weight: 1 },
  ];
  const tone = ["energic", "umor", "cald", "calm"].filter((t) => b.includes(t));
  if (tone.length || b.includes("vulgar")) required.push({ criterion_id: "ton_limbaj", desired: [...tone, ...(b.includes("vulgar") ? ["fără limbaj vulgar"] : [])].join(", "), weight: 0.6 });
  if (/(engagement ridicat|engagement mare|engagement bun|performant|vizualizari mari|multe vizualizari)/.test(b))
    required.push({ criterion_id: "performanta", desired: /engagement/.test(b) ? "engagement ridicat" : "vizualizări mari", weight: 0.7 });
  if (/(comunitate autentica|audienta autentica|engagement real|engagement autentic|urmaritori reali)/.test(b))
    required.push({ criterion_id: "autenticitate", desired: "comunitate autentică, fără anomalii de engagement", weight: 0.4 });
  if (/(rutin|recenzi|review|tutorial|haul)/.test(b)) required.push({ criterion_id: "format_stil", desired: ["rutine", "recenzii", "tutoriale", "haul"].filter((w) => b.includes(norm(w).slice(0, 5))).join(", ") || "recenzii", weight: 0.6 });

  // excluderile: câte una pe semnal standard (flag_key), una pentru mărcile numite (brands), plus „autenticitate”
  const sev = sensitivity === "mare" ? 1 : 0.8;
  const excluded: ParsedBrief["excluded"] = FLAG_TOPICS.filter(([re]) => re.test(b)).map(([, key, condition]) => ({
    criterion_id: null,
    condition,
    severity: sev,
    hard: false,
    flag_key: key,
    brands: [],
  }));
  if (b.includes("fast-food") || b.includes("fast food")) excluded.push({ criterion_id: null, condition: "fast-food", severity: sev, hard: false, flag_key: null, brands: [] });
  const brands = promotedBrands(brief);
  if (brands.length) {
    const days = /ultimele\s+(\d+)\s*(?:de\s*)?zile/.exec(b)?.[1] ?? "90";
    excluded.push({ criterion_id: null, condition: `promovează ${brands.join(" sau ")} în ultimele ${days} de zile`, severity: 1, hard: true, flag_key: null, brands });
  }
  if (/(engagement (suspect|cumparat|fals)|followeri falsi|urmaritori falsi|boti)/.test(b))
    excluded.push({ criterion_id: "autenticitate", condition: "anomalii de engagement", severity: 0.6, hard: false, flag_key: null, brands: [] });

  const age = /(\d{2})\s*[–-]\s*(\d{2})/.exec(brief);
  const team = /(?:top|primii|primele|cei mai \p{L}+|cele mai \p{L}+)\s+(\d{1,2})\b/u.exec(b) ?? /\b(\d{1,2})\s+(?:de\s+)?(?:influenceri|creatori|conturi)/.exec(b);
  // mărimile de cont, doar din propozițiile care vorbesc despre ele („micro-influenceri, audiențe medii și mari”)
  const tiers = new Set<NonNullable<ParsedBrief["follower_tiers"]>[number]>();
  for (const sent of b.split(/[.!?\n]/).filter((x) => /(nano|micro|macro|audient)/.test(x))) {
    if (/nano/.test(sent)) tiers.add("nano");
    if (/micro/.test(sent)) tiers.add("micro");
    if (/\bmedi[ie]\b|\bmedii\b/.test(sent)) tiers.add("mediu");
    if (/\bmari\b|\bmare\b|macro/.test(sent)) tiers.add("mare");
  }
  const gender = /(femei|feminin|fete\b|mamici)/.test(b) ? "feminin" : /(barbati|masculin|baieti)/.test(b) ? "masculin" : null;
  return {
    campaign_name: name,
    brand: null,
    audience: { age_range: age ? `${age[1]}-${age[2]}` : null, countries: ["RO"], language: "ro", gender, interests: themes },
    required,
    excluded,
    team_size: team ? Math.max(1, Math.min(50, Number(team[1]))) : null,
    follower_tiers: [...tiers],
    sensitivity,
    lambda: LAMBDA_BY_SENSITIVITY[sensitivity],
    parsed_by: "euristic",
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
  backgroundFlags: () => BACKGROUND_FLAGS,
  influencers: ({ inRoster }: { inRoster?: boolean | null }) =>
    db.influencers.filter((i) => inRoster == null || i.in_roster === inRoster).map(influencer),
  influencer: ({ id }: { id: string }) => {
    const i = influencerById(Number(id));
    return i ? influencer(i) : null;
  },
  video: ({ id }: { id: string }) => {
    const v = videoById(id);
    return v ? video(v) : null;
  },
  graph: ({ minWeight, campaignId }: { minWeight: number; campaignId?: string | null }) => {
    const cid = campaignId ? Number(campaignId) : null;
    const edges = db.edges.filter((e) => e.weight >= minWeight || e.affinity >= minWeight);
    const ids = new Set(edges.flatMap((e) => [e.src_id, e.dst_id]));
    const nodes = db.influencers
      // conturile adăugate apar imediat, ca noduri „în coadă” (02, „Adăugarea unui influencer”)
      .filter((i) => i.is_analyzed || i.tracked || ids.has(i.id))
      .map((i) => {
        const s = cid ? scoreOf(cid, i.id) : null;
        return {
          id: String(i.id),
          handle: i.handle,
          platform: up(i.platform),
          inRoster: i.in_roster,
          isAnalyzed: i.is_analyzed,
          tracked: i.tracked,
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
  press: async () =>
    (await pressCreators()).map(({ handle, ...p }) => {
      const i = db.influencers.find((x) => x.handle.toLowerCase() === handle.toLowerCase());
      return { ...p, influencer: i ? influencer(i) : null, collection: collectionOf(p.id) };
    }),

  // Mutation
  addInfluencer: async ({
    input,
  }: {
    input: { platform: string; handle: string; displayName?: string | null; inRoster: boolean; watchBrief?: string | null; questions: string[] };
  }) => {
    await sleep(700);
    const h = input.handle.trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9._-]{2,40}$/.test(h)) throw new Error(`Handle invalid: „${input.handle}”. Folosește doar litere, cifre, punct, minus și underscore.`);
    const platform = input.platform.toLowerCase() as InfluencerRow["platform"];
    const brief = input.watchBrief?.trim() || null;
    let i = db.influencers.find((x) => x.platform === platform && x.handle === h);
    const created = !i;
    if (!i) {
      i = {
        id: db.seq.influencer++,
        handle: h,
        platform,
        display_name: input.displayName?.trim() || null,
        in_roster: input.inRoster,
        is_analyzed: false,
        followers: null,
        aliases: [],
        tracked: true,
        watch_brief: brief,
        added_at: nowIso(),
      };
      db.influencers.push(i);
    } else {
      i.tracked = true;
      i.in_roster = input.inRoster || i.in_roster;
      i.display_name = input.displayName?.trim() || i.display_name;
      if (brief) i.watch_brief = i.watch_brief && i.watch_brief !== brief ? `${i.watch_brief}\n\n${brief}` : brief;
    }
    const tracked: CustomCriterionRow[] = [];
    const declined: { question: string; reason: string }[] = [];
    for (const raw of input.questions) {
      const q = raw.trim();
      if (!q) continue;
      if (q.length > 300) {
        declined.push({ question: q, reason: "Întrebarea e prea lungă (maxim 300 de caractere)." });
        continue;
      }
      const plan = planOf(q);
      if (plan.status === "declined") declined.push({ question: q, reason: plan.reason });
      else tracked.push(addCustomCriterion(i.id, q));
    }
    touchedInfluencers.add(i.id);
    saveState();
    return { influencer: influencer(i), created, trackedCriteria: tracked.map(customCriterion), declined };
  },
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
    // până răspunde modelul, campania are parsarea euristică; pagina arată „în analiză” până la ready
    const parsed = fakeParse(name, brief);
    const c: CampaignRow = {
      id: db.seq.campaign++,
      name,
      brief,
      parsed,
      lambda: parsed.lambda,
      active: true,
      created_at: nowIso(),
      status: "analyzing",
      progress: { stage: "brief", done: 0, total: 1 },
      summary: null,
    };
    db.campaigns.push(c);
    saveState();
    const job = analyzeCampaign(c, { parse: true });
    // fără model totul e local și rapid: campania se întoarce gata
    if (!LLM_ANY) await job;
    return campaign(c);
  },
  updateCampaignParsed: async ({ id, parsed }: { id: string; parsed: unknown }) => {
    const c = campaignOrThrow(id);
    const r = ParsedBrief.safeParse(parsed);
    if (!r.success) throw new Error(`ParsedBrief invalid: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    c.parsed = { ...r.data, parsed_by: "om" };
    c.lambda = LAMBDA_BY_SENSITIVITY[r.data.sensitivity];
    // corectura omului nu se mai trece prin model; fit-ul se reface doar unde cerințele s-au schimbat (fits.json)
    const job = analyzeCampaign(c, { parse: false });
    if (!LLM_ANY) await job;
    return campaign(c);
  },
  setCampaignActive: ({ id, active }: { id: string; active: boolean }) => {
    const c = campaignOrThrow(id);
    c.active = active;
    saveState();
    return campaign(c);
  },
  scoreCampaign: async ({ id }: { id: string }) => {
    const c = campaignOrThrow(id);
    // „Recalculează”: refacem analiza fără parsare; tot ce nu s-a schimbat vine din cache (fits.json, verdicte, llm-cache)
    const job = analyzeCampaign(c, { parse: false });
    if (!LLM_ANY) await job;
    return scoresOf(c.id).map(scoreResult);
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
    const r = await runSearchAsync(Number(influencerId), question);
    saveState();
    return clipSearch(r);
  },
  addCustomCriterion: async ({ influencerId, question }: { influencerId: string; question: string }) => {
    const c = addCustomCriterion(Number(influencerId), question);
    if (influencerById(c.influencer_id)?.is_analyzed) c.last_search_id = (await runSearchAsync(c.influencer_id, c.question, c.id)).id;
    saveState();
    return customCriterion(c);
  },
  removeCustomCriterion: ({ id }: { id: string }) => {
    const ok = removeCustomCriterion(Number(id));
    saveState();
    return ok;
  },
  setLegalName: ({ influencerId, legalName }: { influencerId: string; legalName?: string | null }) => {
    // pe site-ul public, fără autentificare, oricine ar putea pune un nume pe profilul unui om real
    if (process.env.PROTO_PUBLIC) throw new Error("Numele legal se poate confirma doar din instalarea internă.");
    const i = influencerById(Number(influencerId));
    if (!i) throw new Error(`Influencerul ${influencerId} nu există.`);
    setLegalName(i.id, legalName ?? null);
    return influencer(i);
  },
  collectPress: ({ creatorId }: { creatorId: string }) => startCollection(creatorId),
  runBackgroundCheck: async ({ influencerId }: { influencerId: string }) => {
    const i = influencerById(Number(influencerId));
    if (!i) throw new Error(`Influencerul ${influencerId} nu există.`);
    if (i.is_analyzed) {
      await verifyBackground(i.id);
      backgroundCheckedAt.set(i.id, nowIso());
    }
    return backgroundCheck(i.id);
  },
};

// ---------------------------------------------------------------------------
// Ce creează utilizatorii (campanii, criterii urmărite, căutări) se păstrează în .data/state.json

const STATE_FILE = join(DATA_DIR, "state.json");

/** Conturile adăugate sau modificate din site (addInfluencer); se salvează întregi, ca să nu se piardă la repornire. */
const touchedInfluencers = new Set<number>();

function saveState() {
  const influencers = db.influencers.filter((i) => touchedInfluencers.has(i.id));
  writeFileSync(
    STATE_FILE,
    JSON.stringify(
      {
        campaigns: db.campaigns,
        criteria: searchDb.criteria,
        searches: searchDb.searches,
        influencers,
        seq: { campaign: db.seq.campaign, influencer: db.seq.influencer, ...searchDb.seq },
      },
      null,
      1,
    ),
  );
}

function loadState() {
  if (!existsSync(STATE_FILE)) return;
  const st = JSON.parse(readFileSync(STATE_FILE, "utf8")) as {
    campaigns: CampaignRow[];
    criteria: CustomCriterionRow[];
    searches: ClipSearchRow[];
    influencers?: InfluencerRow[];
    seq: { campaign: number; criterion: number; search: number; influencer?: number };
  };
  // conturile adăugate din site: cele noi se adaugă, cele existente își păstrează roster-ul, numele și brief-ul
  for (const saved of st.influencers ?? []) {
    if (EXCLUDED.has(saved.handle.toLowerCase())) continue;
    const existing = db.influencers.find((x) => x.platform === saved.platform && x.handle === saved.handle);
    if (existing) Object.assign(existing, { tracked: true, in_roster: saved.in_roster, display_name: saved.display_name, watch_brief: saved.watch_brief });
    else db.influencers.push(saved);
    touchedInfluencers.add(existing?.id ?? saved.id);
  }
  if (st.seq.influencer) db.seq.influencer = Math.max(db.seq.influencer, st.seq.influencer);
  db.campaigns.push(...st.campaigns);
  searchDb.criteria.push(...st.criteria);
  searchDb.searches.push(...st.searches);
  db.seq.campaign = st.seq.campaign;
  searchDb.seq.criterion = st.seq.criterion;
  searchDb.seq.search = st.seq.search;
}

/**
 * Verifică cu modelul condițiile excluse ale unei campanii, apoi recalculează scorurile
 * și anunță schimbările pe subscription, ca site-ul să se reîmprospăteze.
 */
const verifying = new Map<number, Promise<void>>();
function verifyCampaign(c: CampaignRow, onProgress?: (done: number, total: number) => void): Promise<void> {
  const running = verifying.get(c.id);
  if (running) return running;
  const p = (async () => {
    const before = new Map(scoresOf(c.id).map((s) => [s.influencer_id, s.score]));
    const conditions = c.parsed.excluded.filter((ex) => !ex.criterion_id);
    // progresul: creatori verificați, însumați peste condiții (fiecare condiție raportează done/total pe creatori)
    const parts = conditions.map(() => ({ done: 0, total: 0 }));
    const report = () => onProgress?.(parts.reduce((a, x) => a + x.done, 0), parts.reduce((a, x) => a + x.total, 0));
    report();
    await Promise.all(
      conditions.map((ex, i) =>
        verifyCondition(ex.condition, { flagKey: ex.flag_key ?? null, brands: ex.brands ?? [] }, (done, total) => {
          parts[i] = { done, total };
          report();
        }),
      ),
    );
    for (const s of scoreCampaign(c)) {
      const b = before.get(s.influencer_id);
      if (b !== undefined && Math.abs(b - s.score) >= 0.005) bus.publish(scoreChangeEvent({ campaignId: c.id, influencerId: s.influencer_id, before: b, after: s.score }));
    }
  })().finally(() => verifying.delete(c.id));
  verifying.set(c.id, p);
  return p;
}

// ---------------------------------------------------------------------------
// Analiza unei campanii în fundal: brief → fit → riscuri → scor → rezumat (status analyzing → ready / failed)

/** Echipa cerută: argumentul din GraphQL, altfel mărimea din brief, altfel 4. */
const teamSize = (c: CampaignRow, k?: number | null) => Math.max(1, Math.min(50, k ?? c.parsed.team_size ?? 4));

const analyses = new Map<number, { job: Promise<void>; again: { parse: boolean } | null }>();

/**
 * Pornește analiza; dacă una rulează deja pentru campanie, o programează după ea (cu cererea cea mai largă),
 * ca o corectură venită în timpul analizei să nu se piardă și două analize să nu scrie peste aceeași campanie.
 */
function analyzeCampaign(c: CampaignRow, opts: { parse: boolean }): Promise<void> {
  const cur = analyses.get(c.id);
  if (cur) {
    cur.again = { parse: opts.parse || (cur.again?.parse ?? false) };
    c.status = "analyzing";
    return cur.job;
  }
  const entry: { job: Promise<void>; again: { parse: boolean } | null } = { job: Promise.resolve(), again: null };
  entry.job = (async () => {
    let next: { parse: boolean } | null = opts;
    while (next) {
      entry.again = null;
      await runAnalysis(c, next);
      next = entry.again;
    }
  })().finally(() => analyses.delete(c.id));
  analyses.set(c.id, entry);
  return entry.job;
}

async function runAnalysis(c: CampaignRow, opts: { parse: boolean }) {
  const step = (stage: string, done = 0, total = 1) => {
    c.progress = { stage, done, total };
  };
  c.status = "analyzing";
  c.error = undefined;
  try {
    if (opts.parse) {
      step("brief");
      try {
        // cu modelul oprit, parseBrief răspunde doar din cache; altfel rămâne parsarea euristică de la creare
        c.parsed = { ...(await parseBrief(c.name, c.brief)), parsed_by: "model" };
      } catch (e) {
        if (modelFor("brief")) console.error(`[brief] parsarea cu modelul a eșuat, folosesc parsarea euristică: ${(e as Error).message}`);
        c.parsed = fakeParse(c.name, c.brief);
      }
      c.lambda = c.parsed.lambda;
      saveState();
    }
    step("fit", 0, 0);
    // codul calculează întâi clasamentul (fără model), ca fit-ul cu modelul să meargă doar la creatorii cu ceva pe nișă
    scoreCampaign(c);
    // un brief citit fără model (limita pe oră atinsă sau modelul a eșuat) nu mai cheltuie apeluri nici pe fit
    if (c.parsed.parsed_by !== "euristic") await computeFits(c, (done, total) => step("fit", done, total), nicheCandidates(c));
    step("riscuri", 0, 0);
    await verifyCampaign(c, (done, total) => step("riscuri", done, total));
    step("scor");
    scoreCampaign(c);
    step("rezumat");
    c.summary = await summarize(c);
    c.status = "ready";
  } catch (e) {
    console.error(`[campanie ${c.id}] analiza a eșuat: ${(e as Error).message}`);
    c.status = "failed";
    c.error = (e as Error).message.slice(0, 300);
    // un clasament din ce există e mai util decât niciunul
    try {
      scoreCampaign(c);
    } catch {}
  } finally {
    c.progress = null;
    saveState();
  }
}

const SUMMARY_SYSTEM = `Scrii rezumatul unei campanii de selecție a influencerilor TikTok din România, pentru omul de marketing care a scris brief-ul.
Reguli:
1. Între 4 și 6 propoziții scurte, în total cel mult 120 de cuvinte, în română, text simplu, fără liste, titluri sau markdown.
2. Spui cine e cel mai potrivit și de ce (un fapt concret din fișă: teme, formate, colaborări, public), ce au în comun ceilalți din echipa propusă (numești cel mult 4 conturi în total) și ce riscuri sau semne de întrebare au rămas. Nu repeți toate cifrele: alegi una-două care contează.
3. Folosești doar ce apare în datele primite (fișe, scoruri, motive, riscuri). Nu inventezi cifre, colaborări sau fapte; numele conturilor le scrii cu @.
4. Riscurile marcate „de verificat” le spui ca de verificat, nu ca fapte. Nu scrii nimic despre persoană (religie, orientare, sănătate, etnie, convingeri politice).
5. Dacă potrivirea e slabă la toți (scoruri sub 0.5), spui asta direct.`;

const SUMMARY_SCHEMA = {
  type: "object",
  properties: { summary: { type: "string" } },
  required: ["summary"],
  additionalProperties: false,
};

/** Rezumatul scris de model din echipa propusă, scoruri, motive și riscuri; null fără model sau la eroare. */
async function summarize(c: CampaignRow): Promise<string | null> {
  if (!modelFor("summary")) return c.summary ?? null;
  const team = teamOf(c.id, teamSize(c));
  const top = scoresOf(c.id).slice(0, Math.max(10, teamSize(c)));
  if (!top.length) return null;
  const inTeam = new Set(team?.members.map((m) => m.influencer_id));
  const name = (id: string) => PSEUDO_CRITERIA[id] ?? criterionById(id)?.name ?? id;
  const line = (s: ScoreRow, i: number) => {
    const ex = s.explanation;
    const reasons = ex.fit_breakdown.map((f) => `${name(f.criterion_id)} ${f.match.toFixed(2)}${f.reason ? `: ${f.reason}` : ""}`).join("; ");
    const risk = ex.own_risk ? `risc ${s.risk.toFixed(2)} „${ex.own_risk.condition}” în ${ex.own_risk.video_ids.length} clipuri` : "fără risc găsit";
    const unverified = s.unverified.length ? `; de verificat: ${s.unverified.map(name).join(", ")}` : "";
    return `${i + 1}. @${handle(s.influencer_id)}${inTeam.has(s.influencer_id) ? " (în echipă)" : ""}: scor ${s.score.toFixed(2)}, potrivire ${s.fit.toFixed(2)}, ${risk}, penalizare legături ${s.penalty.toFixed(2)}. Motive: ${reasons}${unverified}. ${ex.text}`;
  };
  const cards = (team?.members ?? top.slice(0, 4)).map((m) => creatorCard(m.influencer_id)).join("\n\n");
  const prompt = [
    `CAMPANIA: ${c.name}`,
    `BRIEF\n${c.brief}`,
    `CE AM ÎNȚELES\n${JSON.stringify({ required: c.parsed.required, excluded: c.parsed.excluded.map((x) => x.condition), audience: c.parsed.audience, team_size: c.parsed.team_size, follower_tiers: c.parsed.follower_tiers })}`,
    `CLASAMENT (primii ${top.length} din ${scoresOf(c.id).length})\n${top.map(line).join("\n")}`,
    `FIȘELE ECHIPEI PROPUSE\n${cards}`,
  ].join("\n\n");
  try {
    const r = await ask("summary", SUMMARY_SYSTEM, prompt, SUMMARY_SCHEMA, (x) => {
      const t = (x as { summary?: unknown }).summary;
      if (typeof t !== "string" || t.trim().length < 40) throw new Error("rezumat gol");
      return t.trim();
    });
    return r;
  } catch (e) {
    console.error(`[campanie ${c.id}] rezumatul a eșuat: ${(e as Error).message}`);
    return null;
  }
}

loadState();
for (const c of db.campaigns) {
  scoreCampaign(c);
  // o analiză întreruptă de o repornire se reia (ce era gata vine din cache)
  if (c.status === "analyzing") void analyzeCampaign(c, { parse: true });
}

export { verifyCampaign, verifyCandidates };
