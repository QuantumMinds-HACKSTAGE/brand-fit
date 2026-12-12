// Starea mock în memorie și regulile din docs: dosar construit din dovezi (05), muchii din interacțiuni (plan-graf).

import {
  CAMPAIGNS,
  CRITERIA,
  INFLUENCERS,
  PROFILES,
  RELATIONS,
  RESERVED,
  type AlertRow,
  type CampaignRow,
  type CriterionRow,
  type DossierRow,
  type EdgeRow,
  type EvidenceRow,
  type InfluencerRow,
  type InteractionKind,
  type InteractionRow,
  type Item,
  type MetricsRow,
  type Profile,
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

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(42);
const pad = (n: number) => String(n).padStart(2, "0");

export const db = {
  criteria: structuredClone(CRITERIA) as CriterionRow[],
  influencers: structuredClone(INFLUENCERS) as InfluencerRow[],
  videos: [] as VideoRow[],
  dossier: [] as DossierRow[],
  interactions: [] as InteractionRow[],
  edges: [] as EdgeRow[],
  campaigns: structuredClone(CAMPAIGNS) as CampaignRow[],
  scores: [] as ScoreRow[],
  runs: [] as RunRow[],
  alerts: [] as AlertRow[],
  metrics: new Map<number, MetricsRow>(),
  summaries: new Map<number, string>(),
  seq: { interaction: 1, campaign: 3, run: 1, alert: 1 },
};

export const influencerById = (id: number) => db.influencers.find((i) => i.id === id);
export const criterionById = (id: string) => db.criteria.find((c) => c.id === id);
export const videoById = (id: string) => db.videos.find((v) => v.id === id);
export const profileById = (id: number): Profile | undefined => PROFILES.find((p) => p.id === id);

export function videosOf(influencerId: number, opts: { processedOnly?: boolean } = {}) {
  return db.videos
    .filter((v) => v.influencer_id === influencerId && (!opts.processedOnly || v.processed_at))
    .sort((a, b) => b.posted_at.localeCompare(a.posted_at));
}

export const processedCount = (influencerId: number) => videosOf(influencerId, { processedOnly: true }).length;

// ---------------------------------------------------------------------------
// Dosar

export const FLAG_LABELS: Record<string, string> = {
  alcool: "alcool",
  tutun_vape: "tutun sau vape",
  pariuri: "pariuri",
  violenta: "violență",
  continut_politic: "conținut politic",
  droguri: "droguri",
  continut_sexual: "conținut sexual",
  controversa: "controverse",
};

const FLAG_QUOTES: Record<string, string> = {
  alcool: "frame 3: pahar cu băutură alcoolică în mâna creatorului",
  tutun_vape: "frame 2: vape în cadru",
  pariuri: "frame 2: logo de casă de pariuri și cod promoțional în descriere",
  violenta: "frame 5: îmbrâncire în timpul farsei",
  continut_politic: "transcript: „vorbim azi despre alegeri și despre ce au promis partidele”",
  droguri: "transcript: referire explicită la droguri",
  continut_sexual: "frame 4: conținut sugestiv",
  controversa: "comentarii de top: reacții negative la farsă și cereri de scuze",
};

/** confidence = min(1, n/5) × 0.5^(zile de la ultima dovadă / 90), din 05-dosar-influencer.md */
export function confidenceOf(evidence: EvidenceRow[], at = Date.now()) {
  if (evidence.length === 0) return 0;
  const last = Math.max(...evidence.map((e) => Date.parse(e.posted_at)));
  const days = Math.max(0, (at - last) / DAY);
  return round(Math.min(1, evidence.length / 5) * 0.5 ** (days / 90));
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
      value: c.type === "list" ? { items: [] } : c.type === "flags" ? { flags: {} } : null,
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
  if (c.type === "flags") {
    const flags = (e.value as { flags: Record<string, number> }).flags;
    const total = processedCount(e.influencer_id);
    const parts = Object.entries(flags)
      .filter(([, n]) => n > 0)
      .map(([f, n]) => `${FLAG_LABELS[f] ?? f} în ${n} din ${total} clipuri analizate`);
    if (!parts.length) return null;
    return `Apare ${parts.join("; ")}.`;
  }
  return e.summary;
}

/** Adaugă o dovadă: actualizează value, statusul, încrederea și summary (ca merger.ts). */
export function addEvidence(influencerId: number, criterionId: string, item: string, quote: string, video: VideoRow) {
  const c = criterionById(criterionId)!;
  const e = ensureEntry(influencerId, criterionId);
  e.evidence.push({ video_id: video.id, quote, posted_at: video.posted_at, item });
  e.evidence.sort((a, b) => b.posted_at.localeCompare(a.posted_at));
  if (c.type === "list") {
    const v = e.value as { items: { name: string; count: number }[] };
    const found = v.items.find((i) => i.name === item);
    if (found) found.count += 1;
    else v.items.push({ name: item, count: 1 });
    v.items.sort((a, b) => b.count - a.count);
  } else if (c.type === "flags") {
    const v = e.value as { flags: Record<string, number> };
    v.flags[item] = (v.flags[item] ?? 0) + 1;
  }
  e.status = "are_informatii";
  e.updated_at = nowIso();
  e.confidence = confidenceOf(e.evidence);
  e.summary = summarize(e);
  return e;
}

function setText(influencerId: number, criterionId: string, text: string, videos: VideoRow[], quote: string) {
  const e = ensureEntry(influencerId, criterionId);
  e.value = { text };
  e.summary = text;
  e.evidence = videos.map((v) => ({ video_id: v.id, quote, posted_at: v.posted_at }));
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
  const recent = videosOf(influencerId, { processedOnly: true }).slice(0, 3);
  const ev = recent.map((v) => ({
    video_id: v.id,
    quote: `${fmtK(v.metrics.views)} views, ${fmtK(v.metrics.likes)} like-uri, ${fmtK(v.metrics.comments)} comentarii`,
    posted_at: v.posted_at,
  }));
  const defs: [string, number, string, string][] = [
    ["performanta", m.engagementRate, "engagement_rate", `Mediana views ${fmtK(m.medianViews)}, engagement rate ${pct(m.engagementRate)}.`],
    ["crestere", m.growth, "panta_log_views", `Views în creștere cu aproximativ ${pct(m.growth)} pe săptămână pe ultimele 20 de clipuri.`],
    ["frecventa_postari", m.postsPerWeek, "clipuri_pe_saptamana", `${m.postsPerWeek.toFixed(1)} clipuri pe săptămână în ultimele 8 săptămâni.`],
    [
      "autenticitate",
      m.anomalyScore,
      "scor_anomalie",
      m.anomalyScore >= 0.4
        ? `Anomalii de engagement (scor ${m.anomalyScore.toFixed(2)}): raportul comentarii/views este mult sub mediana setului.`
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
    e.status = ev.length ? "are_informatii" : "fara_informatii";
    e.confidence = confidenceOf(ev);
    e.updated_at = nowIso();
  }
}

/** Textul randat: regula „Nu sunt informații despre X” aplicată în cod (04-criterii.md). */
export function renderText(e: DossierRow): string {
  const c = criterionById(e.criterion_id)!;
  if (e.status === "fara_informatii" || e.evidence.length === 0) {
    const n = processedCount(e.influencer_id);
    if (c.id === "brand_safety" && n > 0) return `Nu au fost găsite semnale de brand safety în ${n} clipuri analizate.`;
    return `Nu sunt informații despre ${c.name}.`;
  }
  return e.summary ?? "";
}

// ---------------------------------------------------------------------------
// Graf: interacțiuni și muchii

const G: Record<InteractionKind, number> = { co_appearance: 1, duet_stitch: 0.6, mention: 0.4, shared_sound: 0, shared_brand: 0 };
const AFFINITY: Record<InteractionKind, number> = { co_appearance: 0, duet_stitch: 0, mention: 0, shared_sound: 1, shared_brand: 1 };
const ALPHA = 0.5;
const HALF_LIFE = 90;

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

/** w_ij = 1 − exp(−α Σ g_tip · 0.5^(vârstă/T)), din plan-graf-influenceri.md */
export function recomputeEdge(a: number, b: number) {
  const [s, d] = a < b ? [a, b] : [b, a];
  const list = interactionsBetween(s, d);
  let sum = 0;
  let aff = 0;
  const breakdown: Record<string, number> = {};
  for (const i of list) {
    const decay = 0.5 ** (Math.max(0, (Date.now() - Date.parse(i.ts)) / DAY) / HALF_LIFE);
    sum += G[i.type] * decay;
    aff += AFFINITY[i.type] * decay;
    breakdown[i.type] = (breakdown[i.type] ?? 0) + 1;
  }
  const weight = round(1 - Math.exp(-ALPHA * sum));
  const affinity = round(1 - Math.exp(-ALPHA * aff));
  let e = edgeOf(s, d);
  const before = e?.weight ?? 0;
  if (!e) {
    e = { src_id: s, dst_id: d, weight, affinity, breakdown, updated_at: nowIso() };
    db.edges.push(e);
  } else {
    Object.assign(e, { weight, affinity, breakdown, updated_at: nowIso() });
  }
  return { source: s, target: d, before, after: weight };
}

export function addInteraction(row: Omit<InteractionRow, "id">) {
  const i = { ...row, id: db.seq.interaction++ };
  db.interactions.push(i);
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
// Inițializare

function videoUrl(platform: string, handle: string, id: string) {
  if (platform === "instagram") return `https://www.instagram.com/reel/${id}/`;
  if (platform === "youtube") return `https://www.youtube.com/shorts/${id}`;
  return `https://www.tiktok.com/@${handle}/video/${id}`;
}

const slug = (s: string) => norm(s).replace(/[^a-z0-9]+/g, "");

function makeVideo(p: Profile, id: string, postedAt: number, caption: string, processed: boolean): VideoRow {
  const inf = influencerById(p.id)!;
  const views = Math.round(p.metrics.medianViews * (0.6 + rand() * 0.9));
  const er = p.metrics.engagementRate;
  return {
    id,
    influencer_id: p.id,
    platform: inf.platform,
    url: videoUrl(inf.platform, inf.handle, id),
    posted_at: iso(postedAt),
    caption,
    sound_title: p.music?.[0]?.[0] ?? "sunet original",
    metrics: {
      views,
      likes: Math.round(views * er * 0.85),
      comments: Math.round(views * er * 0.08),
      shares: Math.round(views * er * 0.07),
    },
    processed_at: processed ? iso(postedAt + 3_600_000) : null,
  };
}

function pickVideos(influencerId: number, count: number, offset: number, old: boolean) {
  const all = videosOf(influencerId, { processedOnly: true });
  const pool = old ? all.filter((v) => Date.now() - Date.parse(v.posted_at) > 90 * DAY) : all.filter((v) => Date.now() - Date.parse(v.posted_at) <= 90 * DAY);
  const src = pool.length ? pool : all;
  return Array.from({ length: count }, (_, k) => src[(offset + k) % src.length]);
}

const LIST_FIELDS: [keyof Profile, string, (name: string) => string][] = [
  ["themes", "nisa_teme", (n) => `hashtag #${slug(n)} în descriere`],
  ["brands", "colaborari_comerciale", (n) => `descriere: „#reclamă @${slug(n)}”`],
  ["values", "valori_asumate", (n) => `transcript: „e important să vorbim despre ${n}”`],
  ["music", "muzica", (n) => `sunet: ${n}`],
  ["languages", "limba_piata", (n) => `transcript în ${n}`],
];

function init() {
  for (const p of PROFILES) {
    db.metrics.set(p.id, p.metrics);
    db.summaries.set(p.id, p.summary);
    const themes = p.themes ?? [["conținut", 1]];
    for (let n = 1; n <= 10; n++) {
      const old = n > 8;
      const days = old ? 100 + (n - 8) * 30 : n * 3.5 - 2 + (p.id % 3) * 0.4;
      const theme = themes[(n - 1) % themes.length][0];
      makeAndPush(p, `73${pad(p.id)}000${pad(n)}`, NOW - days * DAY, `${theme} ✨ #${slug(theme)} #fyp`, true);
    }
    const reserved = RESERVED[p.id];
    if (reserved) makeAndPush(p, `73${pad(p.id)}00000`, NOW - 0.6 * DAY, reserved.caption, false);
  }

  for (const p of PROFILES) {
    let offset = 0;
    for (const [field, criterionId, quote] of LIST_FIELDS) {
      for (const [name, count, opts] of (p[field] as Item[] | undefined) ?? []) {
        for (const v of pickVideos(p.id, count, offset++, !!opts?.old)) addEvidence(p.id, criterionId, name, quote(name), v);
      }
    }
    for (const [flag, count] of p.flags ?? []) {
      for (const v of pickVideos(p.id, count, offset++, false)) addEvidence(p.id, "brand_safety", flag, FLAG_QUOTES[flag] ?? flag, v);
    }
    const recent = videosOf(p.id, { processedOnly: true });
    if (p.format) setText(p.id, "format_stil", p.format, recent.slice(0, 3), "descrierea și frame-urile clipului");
    if (p.tone) setText(p.id, "ton_limbaj", p.tone, recent.slice(1, 4), "transcript: fragment reprezentativ");
    if (p.audience) setText(p.id, "reactia_audientei", p.audience, recent.slice(0, 2), "comentarii de top");
  }
  for (const p of PROFILES) setComputed(p.id);
  for (const p of PROFILES) for (const c of db.criteria) ensureEntry(p.id, c.id);

  for (const [src, dst, counts] of RELATIONS) {
    const vids = videosOf(src, { processedOnly: true });
    const dstHandle = influencerById(dst)!.handle;
    let k = src;
    for (const [type, n] of Object.entries(counts) as [InteractionKind, number][]) {
      for (let j = 0; j < n; j++) {
        const v = vids[k++ % vids.length];
        addInteraction({
          video_id: v.id,
          src_id: src,
          dst_id: dst,
          type,
          source: type === "co_appearance" ? "llm" : "metadata",
          ts: v.posted_at,
          evidence_text: interactionEvidence(type, dstHandle, v.sound_title),
        });
      }
    }
  }
  const pairs = new Set(db.interactions.map((i) => pairKey(i.src_id, i.dst_id)));
  for (const key of pairs) {
    const [a, b] = key.split("-").map(Number);
    recomputeEdge(a, b);
  }
}

function makeAndPush(p: Profile, id: string, t: number, caption: string, processed: boolean) {
  db.videos.push(makeVideo(p, id, t, caption, processed));
}

init();
