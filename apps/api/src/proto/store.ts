// Starea în memorie a prototipului și regulile din docs: dosar construit din dovezi (05), muchii din interacțiuni (plan-graf).
// Portat din apps/web/mocks/store.ts. Datele vin din snapshot-ul de pe computebox (scripts/snapshot.sh) și din
// dosarele generate de scripts/buildDossiers.ts, nu din profiluri fictive.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR } from "./paths";
import {
  CAMPAIGNS,
  CERTAINTY,
  CRITERIA,
  type AlertRow,
  type CampaignRow,
  type CriterionRow,
  type DossierRow,
  type EdgeRow,
  type EvidenceRow,
  type EvidenceType,
  type InfluencerRow,
  type InteractionKind,
  type InteractionRow,
  type MetricsRow,
  type RunRow,
  type ScoreRow,
  type VideoRow,
} from "./data";

export const DAY = 86_400_000;
export const NOW = Date.now();
export const iso = (t: number) => new Date(t).toISOString();
export const nowIso = () => new Date().toISOString();
export const round = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

/** Normalizare pentru potriviri de text: fără diacritice, litere mici. */
export const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();


export const db = {
  criteria: structuredClone(CRITERIA) as CriterionRow[],
  influencers: [] as InfluencerRow[],
  videos: [] as VideoRow[],
  dossier: [] as DossierRow[],
  interactions: [] as InteractionRow[],
  edges: [] as EdgeRow[],
  campaigns: structuredClone(CAMPAIGNS) as CampaignRow[],
  scores: [] as ScoreRow[],
  runs: [] as RunRow[],
  alerts: [] as AlertRow[],
  metrics: new Map<number, MetricsRow>(),
  seq: { interaction: 1, campaign: 1, run: 1, alert: 1, influencer: 1000 },
  /** crește la fiecare schimbare a dosarelor sau a interacțiunilor; invalidează cache-urile de căutare */
  version: 1,
};

export const influencerById = (id: number) => db.influencers.find((i) => i.id === id);
export const criterionById = (id: string) => db.criteria.find((c) => c.id === id);
/** Indexul clipurilor, refăcut doar când se adaugă sau se scot clipuri. Rândurile sunt aceleași obiecte ca în db.videos. */
let index = { list: null as (typeof db.videos) | null, size: -1, byId: new Map<string, (typeof db.videos)[number]>(), byOwner: new Map<number, typeof db.videos>() };
function videoIndex() {
  if (index.list !== db.videos || index.size !== db.videos.length) {
    index = { list: db.videos, size: db.videos.length, byId: new Map(), byOwner: new Map() };
    for (const v of db.videos) {
      if (!index.byId.has(v.id)) index.byId.set(v.id, v);
      const own = index.byOwner.get(v.influencer_id);
      if (own) own.push(v);
      else index.byOwner.set(v.influencer_id, [v]);
    }
  }
  return index;
}
export const videoById = (id: string) => videoIndex().byId.get(id);

export function videosOf(influencerId: number, opts: { processedOnly?: boolean } = {}) {
  return (videoIndex().byOwner.get(influencerId) ?? [])
    .filter((v) => !opts.processedOnly || v.processed_at)
    .sort((a, b) => b.posted_at.localeCompare(a.posted_at));
}

export const processedCount = (influencerId: number) => videosOf(influencerId, { processedOnly: true }).length;

// ---------------------------------------------------------------------------
// Dosar

export const COMPUTED_IDS = new Set(["performanta", "crestere", "frecventa_postari", "autenticitate"]);

/**
 * Încrederea unei intrări (05): noisy-OR peste dovezi, cu certitudinea tipului și decay pe vechime.
 * confidence = 1 − Π (1 − c_k · 0.5^(v_k / 90))
 */
export function confidenceOf(evidence: { posted_at: string; evidence_type: EvidenceType | null }[], at = Date.now()) {
  let keep = 1;
  for (const e of evidence) {
    if (!e.evidence_type) continue;
    const days = Math.max(0, (at - Date.parse(e.posted_at)) / DAY);
    keep *= 1 - CERTAINTY[e.evidence_type] * 0.5 ** (days / 90);
  }
  return round(1 - keep);
}

export function entryOf(influencerId: number, criterionId: string) {
  return db.dossier.find((e) => e.influencer_id === influencerId && e.criterion_id === criterionId);
}

function ensureEntry(influencerId: number, criterionId: string): DossierRow {
  let e = entryOf(influencerId, criterionId);
  if (!e) {
    const c = criterionById(criterionId)!;
    e = {
      influencer_id: influencerId,
      criterion_id: criterionId,
      status: "fara_informatii",
      summary: null,
      value: c.type === "list" ? { items: [] } : null,
      confidence: 0,
      evidence: [],
      updated_at: nowIso(),
    };
    db.dossier.push(e);
  }
  return e;
}

const daysAgo = (isoDate: string) => Math.round((Date.now() - Date.parse(isoDate)) / DAY);
const clips = (n: number) => (n === 1 ? "1 clip" : `${n} clipuri`);

function summarize(e: DossierRow): string | null {
  const c = criterionById(e.criterion_id)!;
  if (c.type === "list") {
    const items = (e.value as { items: { name: string; count: number }[] }).items;
    if (!items.length) return null;
    const parts = items.map((it) => {
      if (c.id === "colaborari_comerciale") {
        const last = e.evidence.find((ev) => ev.item === it.name);
        return `${it.name} (${clips(it.count)}, ultima dată acum ${last ? daysAgo(last.posted_at) : "?"} zile)`;
      }
      return `${it.name} (${clips(it.count)})`;
    });
    const lead: Record<string, string> = {
      nisa_teme: "Teme recurente",
      colaborari_comerciale: "Branduri promovate",
      valori_asumate: "Susține explicit",
      muzica: "Muzică folosită",
      limba_piata: "Limbi",
    };
    return `${lead[c.id] ?? c.name}: ${parts.join(", ")}.`;
  }
  return e.summary;
}

/**
 * Adaugă o dovadă, ca merger.ts (05): dovezile sunt unice pe (video_id, item), iar value, statusul,
 * încrederea și summary se recalculează din dovezi.
 */
export function addEvidence(influencerId: number, criterionId: string, item: string, quote: string, video: VideoRow, type: EvidenceType) {
  const c = criterionById(criterionId)!;
  const e = ensureEntry(influencerId, criterionId);
  if (e.evidence.some((x) => x.video_id === video.id && x.item === item)) return e;
  e.evidence.push({ video_id: video.id, quote, posted_at: video.posted_at, item, evidence_type: type });
  e.evidence.sort((a, b) => b.posted_at.localeCompare(a.posted_at));
  if (c.type === "list") {
    const counts = new Map<string, number>();
    for (const ev of e.evidence) if (ev.item) counts.set(ev.item, (counts.get(ev.item) ?? 0) + 1);
    e.value = { items: [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count) };
  }
  e.status = "are_informatii";
  e.updated_at = nowIso();
  e.confidence = confidenceOf(e.evidence);
  e.summary = summarize(e);
  db.version++;
  return e;
}

function setText(influencerId: number, criterionId: string, text: string, videos: VideoRow[], quote: string, type: EvidenceType) {
  const e = ensureEntry(influencerId, criterionId);
  e.value = { text };
  e.summary = text;
  e.evidence = videos.map((v) => ({ video_id: v.id, quote, posted_at: v.posted_at, item: null, evidence_type: type }));
  e.status = e.evidence.length ? "are_informatii" : "fara_informatii";
  e.confidence = confidenceOf(e.evidence);
}

const fmtK = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

function percentile(value: number, all: number[]) {
  const below = all.filter((x) => x < value).length;
  return round(below / Math.max(1, all.length - 1), 2);
}

/** Criteriile calculate (metrics.ts), fără LLM. */
export function setComputed(influencerId: number) {
  const m = db.metrics.get(influencerId);
  if (!m) return;
  const all = [...db.metrics.values()];
  const processed = videosOf(influencerId, { processedOnly: true });
  // dovezile unui criteriu calculat sunt clipurile folosite în calcul (ultimele 20); încrederea = min(1, clipuri / 20)
  const used = processed.slice(0, 20);
  const ev = used.map((v) => ({
    video_id: v.id,
    quote: `${fmtK(v.metrics.views)} views, ${fmtK(v.metrics.likes)} like-uri, ${fmtK(v.metrics.comments)} comentarii`,
    posted_at: v.posted_at,
    item: null,
    evidence_type: null,
  }));
  const defs: [string, number, string, string][] = [
    ["performanta", m.engagementRate, "engagement_rate", `Mediana views ${fmtK(m.medianViews)}, engagement rate ${pct(m.engagementRate)}.`],
    ["crestere", m.growth, "views_vs_anterior", `Vizualizările medii ale ultimelor 10 clipuri: ${m.growth >= 0 ? "+" : ""}${pct(m.growth)} față de cele 10 dinainte.`],
    ["frecventa_postari", m.postsPerWeek, "clipuri_pe_saptamana", `${m.postsPerWeek.toFixed(1)} clipuri pe săptămână în ultimele 8 săptămâni.`],
    [
      "autenticitate",
      m.anomalyScore,
      "scor_anomalie",
      m.anomalyScore >= 0.4
        ? `Anomalii de engagement (scor ${m.anomalyScore.toFixed(2)}): raportul comentarii/views este mult sub mediana setului. Este un semnal de verificat, nu o acuzație.`
        : `Fără anomalii notabile de engagement (scor ${m.anomalyScore.toFixed(2)}).`,
    ],
  ];
  const key: Record<string, keyof MetricsRow> = {
    performanta: "engagementRate",
    crestere: "growth",
    frecventa_postari: "postsPerWeek",
    autenticitate: "anomalyScore",
  };
  for (const [id, value, unit, summary] of defs) {
    const e = ensureEntry(influencerId, id);
    e.value = { value: round(value), unit, percentile: percentile(value, all.map((x) => x[key[id]])) };
    e.summary = summary;
    e.evidence = ev;
    e.status = ev.length >= 3 ? "are_informatii" : "fara_informatii";
    e.confidence = round(Math.min(1, ev.length / 20));
    e.updated_at = nowIso();
  }
}

/** Textul randat: regula „Nu sunt informații despre X” aplicată în cod (04-criterii.md). */
export function renderText(e: DossierRow): string {
  const c = criterionById(e.criterion_id)!;
  if (e.status === "fara_informatii" || e.evidence.length === 0) return `Nu sunt informații despre ${c.name}.`;
  return e.summary ?? "";
}

// ---------------------------------------------------------------------------
// Descrierea profilului (ProfileDescription, 05): propoziții pe teme, regenerate din intrări, fiecare cu clipurile-sursă.
// În API le scrie LLM-ul din value și summary; aici se compun din aceleași câmpuri.

export interface ProfileSentenceRow {
  theme: "vorbire" | "teme" | "formate" | "campanii" | "audienta" | "muzica_limba";
  text: string;
  video_ids: string[];
}

const itemsOf = (e: DossierRow | undefined) => ((e?.value as { items?: { name: string; count: number }[] } | null)?.items ?? []);
const ids = (...entries: (DossierRow | undefined)[]) => [...new Set(entries.flatMap((e) => e?.evidence.map((x) => x.video_id) ?? []))].slice(0, 6);
const has = (e: DossierRow | undefined): e is DossierRow => !!e && e.status === "are_informatii" && e.evidence.length > 0;

export function profileOf(influencerId: number): ProfileSentenceRow[] {
  const get = (id: string) => entryOf(influencerId, id);
  const n = processedCount(influencerId);
  const out: ProfileSentenceRow[] = [];
  const ton = get("ton_limbaj");
  if (has(ton)) out.push({ theme: "vorbire", text: `Ton și registru: ${ton.summary}`, video_ids: ids(ton) });
  const teme = get("nisa_teme");
  if (has(teme)) {
    const top = itemsOf(teme).slice(0, 3).map((i) => `${i.name} (${i.count} din ${n} clipuri)`);
    out.push({ theme: "teme", text: `Face conținut mai ales despre ${top.join(", ")}.`, video_ids: ids(teme) });
  }
  const valori = get("valori_asumate");
  if (has(valori)) out.push({ theme: "teme", text: `Susține explicit ${itemsOf(valori).map((i) => i.name).join(", ")}.`, video_ids: ids(valori) });
  const format = get("format_stil");
  if (has(format)) out.push({ theme: "formate", text: format.summary ?? "", video_ids: ids(format) });
  const collab = get("colaborari_comerciale");
  if (has(collab)) {
    const brands = itemsOf(collab).map((i) => `${i.name} (${i.count} ${i.count === 1 ? "clip" : "clipuri"})`);
    out.push({ theme: "campanii", text: `Branduri promovate sau afișate: ${brands.join(", ")}.`, video_ids: ids(collab) });
  }
  const aud = get("reactia_audientei");
  if (has(aud)) out.push({ theme: "audienta", text: aud.summary ?? "", video_ids: ids(aud) });
  const muzica = get("muzica");
  const limba = get("limba_piata");
  if (has(muzica) || has(limba)) {
    const parts = [
      has(limba) ? `Vorbește în ${itemsOf(limba).map((i) => i.name).join(" și ")}` : null,
      has(muzica) ? `folosește ${itemsOf(muzica).map((i) => i.name).join(", ")}` : null,
    ].filter(Boolean);
    out.push({ theme: "muzica_limba", text: `${parts.join("; ")}.`.replace(/^./, (c) => c.toUpperCase()), video_ids: ids(limba, muzica) });
  }
  return out.filter((x) => x.text && x.video_ids.length);
}

// ---------------------------------------------------------------------------
// Graf: interacțiuni și muchii

// Ponderea muchiei (plan-graf, „Ponderea muchiilor”): contează doar cât de recent e ultimul clip cu o legătură pozitivă,
// w = 0.5^(zile / 60). Co-aparițiile, mențiunile și duet-urile cântăresc la fel; numărul de clipuri e doar informație.
const POSITIVE: InteractionKind[] = ["co_appearance", "mention", "duet_stitch"];
const AFFINITY_TYPES: InteractionKind[] = ["shared_sound", "shared_brand"];
const HALF_LIFE = 60;

export const pairKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

export function edgeOf(a: number, b: number) {
  const [s, d] = a < b ? [a, b] : [b, a];
  return db.edges.find((e) => e.src_id === s && e.dst_id === d);
}

export function interactionsBetween(a: number, b: number) {
  return db.interactions
    .filter((i) => (i.src_id === a && i.dst_id === b) || (i.src_id === b && i.dst_id === a))
    .sort((x, y) => y.ts.localeCompare(x.ts));
}

const recency = (lastIso: string | undefined) =>
  lastIso ? round(0.5 ** (Math.max(0, (Date.now() - Date.parse(lastIso)) / DAY) / HALF_LIFE)) : 0;

/** w_ij = 0.5^(Δ / 60), Δ = zile de la ultima interacțiune pozitivă; afinitatea la fel, din sunet sau brand comun. */
export function recomputeEdge(a: number, b: number) {
  const [s, d] = a < b ? [a, b] : [b, a];
  const list = interactionsBetween(s, d);
  const breakdown: Record<string, number | string> = {};
  for (const i of list) breakdown[i.type] = ((breakdown[i.type] as number | undefined) ?? 0) + 1;
  const lastPositive = list.find((i) => POSITIVE.includes(i.type))?.ts;
  const lastAffinity = list.find((i) => AFFINITY_TYPES.includes(i.type))?.ts;
  if (lastPositive) breakdown.last_at = lastPositive;
  const weight = recency(lastPositive);
  const affinity = recency(lastAffinity);
  let e = edgeOf(s, d);
  const before = e?.weight ?? 0;
  if (!e) {
    e = { src_id: s, dst_id: d, weight, affinity, breakdown: breakdown as Record<string, number>, updated_at: nowIso() };
    db.edges.push(e);
  } else {
    Object.assign(e, { weight, affinity, breakdown, updated_at: nowIso() });
  }
  db.version++;
  return { source: s, target: d, before, after: weight };
}

export function addInteraction(row: Omit<InteractionRow, "id">) {
  const i = { ...row, id: db.seq.interaction++ };
  // sunetul comun nu se mai înregistrează ca interacțiune (vezi init)
  if (row.type !== "shared_sound") db.interactions.push(i);
  return i;
}

export function interactionEvidence(type: InteractionKind, dstHandle: string, sound?: string | null) {
  switch (type) {
    case "co_appearance":
      return `„salut, sunt cu @${dstHandle}” (sec. 3), apar împreună în cadru`;
    case "mention":
      return `descriere: „mulțumesc @${dstHandle} pentru idee”`;
    case "duet_stitch":
      return `duet cu un clip al lui @${dstHandle}`;
    case "shared_sound":
      return `același sunet: „${sound ?? "sunet trending"}”`;
    case "shared_brand":
      return "amândoi promovează același brand";
  }
}

// ---------------------------------------------------------------------------
// Inițializare din snapshot-ul real (scripts/snapshot.sh) și din dosarele generate (scripts/buildDossiers.ts)

interface SnapInfluencer {
  id: number;
  handle: string;
  platform: string;
  display_name: string | null;
  followers: number | null;
  in_roster: boolean | null;
  aliases: string[] | null;
}
interface SnapVideo {
  id: string;
  influencer_id: number;
  url: string;
  posted_at: string;
  duration_s: number | null;
  caption: string | null;
  sound_title: string | null;
  sound_author: string | null;
  metrics: { views?: number; likes?: number; comments?: number; shares?: number; saves?: number } | null;
  top_comments: { text?: string; likes?: number }[] | null;
  deleted_at: string | null;
}
interface SnapInteraction {
  id: number;
  video_id: string;
  src_id: number;
  dst_id: number | null;
  type: InteractionKind;
  source: "metadata" | "llm";
  ts: string;
  evidence_text: string | null;
}
interface Transcript {
  text?: string | null;
  segments?: { start: number; end: number; text: string }[] | null;
}
interface Extras {
  detections: Record<string, { category: string; label: string | null; description: string | null; start: number | null }[]>;
  details: Record<string, { ad: { is_ad?: boolean; ad_authorization?: unknown; brand_organic_type?: unknown }; sticker_texts: string[] }>;
}

/** O dovadă de dosar produsă de scripts/buildDossiers.ts (DossierDiff aplatizat). */
export interface DossierFact {
  influencer_id: number;
  video_id: string;
  criterion_id: string;
  item: string | null;
  summary: string;
  quote: string;
  evidence_type: EvidenceType;
}

const readJson = <T>(name: string, fallback: T): T => {
  const p = join(DATA_DIR, name);
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as T) : fallback;
};

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Transcrierea, în bucăți de circa 240 de caractere, fiecare cu secunda de început, ca citatele să fie scurte. */
function transcriptSignals(t: Transcript): { text: string; evidence_type: EvidenceType }[] {
  const out: { text: string; evidence_type: EvidenceType }[] = [];
  let buf = "";
  let start = 0;
  for (const seg of t.segments ?? []) {
    if (!buf) start = seg.start;
    buf = buf ? `${buf} ${seg.text.trim()}` : seg.text.trim();
    if (buf.length >= 240) {
      out.push({ text: `transcript (sec. ${Math.round(start)}): „${buf}”`, evidence_type: "mentiune_explicita" });
      buf = "";
    }
  }
  if (buf) out.push({ text: `transcript (sec. ${Math.round(start)}): „${buf}”`, evidence_type: "mentiune_explicita" });
  return out;
}

function computeMetrics() {
  const ratios = new Map<number, number>();
  for (const inf of db.influencers) {
    const vids = videosOf(inf.id).filter((v) => v.metrics.views > 0);
    const last20 = vids.slice(0, 20);
    const er = median(last20.map((v) => (v.metrics.likes + v.metrics.comments + v.metrics.shares) / v.metrics.views));
    const recent = median(vids.slice(0, 10).map((v) => v.metrics.views));
    const before = median(vids.slice(10, 20).map((v) => v.metrics.views));
    const since = Date.now() - 56 * DAY;
    const postsPerWeek = vids.filter((v) => Date.parse(v.posted_at) >= since).length / 8;
    ratios.set(inf.id, median(last20.map((v) => v.metrics.comments / v.metrics.views)));
    db.metrics.set(inf.id, {
      medianViews: median(last20.map((v) => v.metrics.views)),
      engagementRate: round(er, 4),
      growth: before > 0 ? round(Math.max(-1, Math.min(2, recent / before - 1))) : 0,
      postsPerWeek: round(postsPerWeek, 2),
      anomalyScore: 0,
    });
  }
  // anomalii de engagement (05): cât de departe e raportul comentarii/views sub mediana setului; semnal, nu acuzație
  const setMedian = median([...ratios.values()].filter((x) => x > 0));
  for (const [id, r] of ratios) {
    const m = db.metrics.get(id)!;
    m.anomalyScore = setMedian > 0 ? round(Math.max(0, Math.min(1, (setMedian - r) / setMedian))) : 0;
  }
}

/** Aplică dovezile generate de scripts/buildDossiers.ts: listele ca elemente, textele ca ultimul rezumat cu dovezi. */
export function applyDossierFacts(facts: DossierFact[]) {
  const textFacts = new Map<string, DossierFact[]>();
  for (const f of facts) {
    const c = criterionById(f.criterion_id);
    const v = videoById(f.video_id);
    if (!c || !v || c.source !== "llm") continue;
    if (c.type === "list" && f.item) addEvidence(f.influencer_id, f.criterion_id, f.item, f.quote, v, f.evidence_type);
    else if (c.type === "text") {
      const key = `${f.influencer_id}|${f.criterion_id}`;
      textFacts.set(key, [...(textFacts.get(key) ?? []), f]);
    }
  }
  for (const list of textFacts.values()) {
    const sorted = list
      .map((f) => ({ f, v: videoById(f.video_id)! }))
      .sort((a, b) => b.v.posted_at.localeCompare(a.v.posted_at));
    const { f } = sorted[0];
    const e = ensureEntry(f.influencer_id, f.criterion_id);
    e.value = { text: f.summary };
    e.summary = f.summary;
    e.evidence = sorted.slice(0, 6).map(({ f: x, v }) => ({ video_id: v.id, quote: x.quote, posted_at: v.posted_at, item: null, evidence_type: x.evidence_type }));
    e.status = "are_informatii";
    e.confidence = confidenceOf(e.evidence);
    e.updated_at = nowIso();
  }
  db.version++;
}

/**
 * Intrările de dosar gata făcute din brandfit_app (pipeline-ul tools/process + tools/appdata), în forma tabelului din 02.
 * Criteriile calculate nu se iau de aici: prototipul le recalculează din clipuri (setComputed).
 */
function applyDossierEntries(rows: DossierRow[]) {
  for (const r of rows) {
    const c = criterionById(r.criterion_id);
    if (!c || c.source !== "llm" || !influencerById(r.influencer_id)) continue;
    const evidence = (r.evidence ?? []).filter((e) => videoById(e.video_id));
    const e = ensureEntry(r.influencer_id, r.criterion_id);
    e.status = r.status === "are_informatii" && evidence.length ? "are_informatii" : "fara_informatii";
    e.summary = r.summary;
    e.value = r.value ?? e.value;
    e.evidence = evidence;
    e.confidence = r.confidence;
    e.updated_at = r.updated_at;
    if (e.status === "are_informatii") dossierInfluencers.add(r.influencer_id);
  }
  db.version++;
}

/** Conturile cu dosar generat (scripts/buildDossiers.ts). Restul au cifre, clipuri și căutare, dar criteriile LLM goale. */
export const dossierInfluencers = new Set<number>();

/**
 * Conturile scoase din site, câte un handle pe rând în .data/excluded_handles.txt: nu apar nicăieri, nici ca nod
 * neurmărit în rețeaua altora. Datele de pe computebox rămân neatinse, deci scoaterea se poate anula.
 */
export const EXCLUDED = new Set(
  (existsSync(join(DATA_DIR, "excluded_handles.txt")) ? readFileSync(join(DATA_DIR, "excluded_handles.txt"), "utf8") : "")
    .split(/\r?\n/)
    .map((h) => h.trim().replace(/^@/, "").toLowerCase())
    .filter((h) => h && !h.startsWith("#")),
);

function init() {
  const all = readJson<SnapInfluencer[]>("influencers.json", []);
  const influencers = all.filter((i) => !EXCLUDED.has(i.handle.toLowerCase()));
  const gone = new Set(all.filter((i) => EXCLUDED.has(i.handle.toLowerCase())).map((i) => i.id));
  if (!influencers.length) throw new Error(`Nu găsesc snapshot-ul în ${DATA_DIR}. Rulează întâi: bash apps/api/scripts/snapshot.sh`);
  const snapshots = readJson<{ influencer_id: number; taken_at: string }[]>("influencer_snapshots.json", []);
  const firstSeen = new Map<number, string>();
  for (const s of snapshots) if (!firstSeen.has(s.influencer_id)) firstSeen.set(s.influencer_id, s.taken_at);
  for (const i of influencers) {
    db.influencers.push({
      id: i.id,
      handle: i.handle,
      platform: (i.platform as InfluencerRow["platform"]) ?? "tiktok",
      display_name: i.display_name,
      in_roster: !!i.in_roster,
      is_analyzed: true,
      followers: i.followers,
      aliases: i.aliases ?? [],
      tracked: true,
      watch_brief: null,
      added_at: firstSeen.get(i.id) ?? "2026-12-12T00:00:00Z",
    });
  }

  const extras = readJson<Extras>("extras.json", { detections: {}, details: {} });
  const handleOf = new Map(influencers.map((i) => [i.id, i.handle]));
  for (const v of readJson<SnapVideo[]>("videos.json", [])) {
    if (v.deleted_at) continue;
    const handle = handleOf.get(v.influencer_id);
    if (!handle) continue;
    const tPath = join(DATA_DIR, "transcripts", handle, `${v.id}.json`);
    const t: Transcript | null = existsSync(tPath) ? (JSON.parse(readFileSync(tPath, "utf8")) as Transcript) : null;
    const signals: VideoRow["signals"] = t ? transcriptSignals(t) : [];
    for (const d of extras.detections[v.id] ?? []) {
      signals.push({ text: `imagine (sec. ${Math.round(d.start ?? 0)}): ${d.label ?? d.category}. ${d.description ?? ""}`.trim(), evidence_type: "frame" });
    }
    const det = extras.details[v.id];
    if (det?.ad?.is_ad || det?.ad?.ad_authorization || det?.ad?.brand_organic_type) {
      signals.push({ text: "eticheta TikTok: conținut de reclamă / parteneriat plătit", evidence_type: "reclama_marcata" });
    }
    for (const st of det?.sticker_texts ?? []) signals.push({ text: `text pe clip: „${st}”`, evidence_type: "mentiune_explicita" });
    const m = v.metrics ?? {};
    db.videos.push({
      id: v.id,
      influencer_id: v.influencer_id,
      platform: "tiktok",
      url: v.url,
      posted_at: v.posted_at,
      caption: v.caption ?? "",
      sound_title: v.sound_title,
      metrics: { views: m.views ?? 0, likes: m.likes ?? 0, comments: m.comments ?? 0, shares: m.shares ?? 0, saves: m.saves ?? 0 },
      // toate clipurile au metadate, cifre și descriere, deci se caută în toate; transcrierea, unde există, adaugă text
      processed_at: v.posted_at,
      transcript: t?.text ?? null,
      top_comments: (v.top_comments ?? []).filter((c) => c.text).map((c) => ({ text: c.text!, likes: c.likes })),
      signals,
    });
  }
  db.videos.sort((a, b) => b.posted_at.localeCompare(a.posted_at));

  for (const x of readJson<SnapInteraction[]>("interactions.json", [])) {
    // același sunet folosit nu e o legătură între oameni (decizii.md): nu intră nici în muchii, nici în rețea
    if (x.type === "shared_sound" || x.dst_id == null || gone.has(x.dst_id) || gone.has(x.src_id) || !videoById(x.video_id)) continue;
    db.interactions.push({ id: x.id, video_id: x.video_id, src_id: x.src_id, dst_id: x.dst_id, type: x.type, source: x.source, ts: x.ts, evidence_text: x.evidence_text });
    db.seq.interaction = Math.max(db.seq.interaction, x.id + 1);
  }
  const pairs = new Set(db.interactions.map((i) => pairKey(i.src_id, i.dst_id)));
  for (const key of pairs) {
    const [a, b] = key.split("-").map(Number);
    recomputeEdge(a, b);
  }

  computeMetrics();
  // dosarele: din brandfit_app (scripts/export_app.py), altfel cele generate local (scripts/buildDossiers.ts)
  const entries = readJson<DossierRow[]>("dossier_entries.json", []);
  if (entries.length) applyDossierEntries(entries);
  const facts = readJson<DossierFact[]>("dossiers.json", []);
  for (const f of facts) dossierInfluencers.add(f.influencer_id);
  applyDossierFacts(facts);
  for (const i of db.influencers) {
    setComputed(i.id);
    for (const c of db.criteria) ensureEntry(i.id, c.id);
  }
}

init();
