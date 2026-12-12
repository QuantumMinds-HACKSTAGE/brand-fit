// Pagina influencerului și pagina clipului (02): semnale cu moment și dreptunghi, transcriere pe rânduri, rețeaua de conturi.
// Datele vin din .data/clips.json (scripts/export_clips.py) și din transcrierile din snapshot.
//
// `controversy` spune doar ce clipuri merită văzute întâi. Nu e risc: riscul vine din condițiile excluse de un brand (04) și
// rămâne în scoring.ts. Un semnal neverificat are status TO_CHECK și cântărește puțin.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { InfluencerRow, VideoRow } from "./data";
import { DATA_DIR } from "./paths";
import { isPenalizing } from "./scoring";
import { EXCLUDED, db, influencerById, round, videoById, videosOf } from "./store";

// ---------------------------------------------------------------------------
// Fișierul exportat

interface Detection {
  id: string;
  category: string;
  label: string | null;
  description: string | null;
  start: number | null;
  end: number | null;
  frame: string | null;
  box: number[] | null;
  box_source: string | null;
}
interface SpeechFlag {
  category: string;
  start: number;
  end: number;
  text: string;
  terms: string[];
}
interface Theme {
  theme: string;
  summary: string | null;
  quote: string | null;
  quote_source: string | null;
  quote_sec: number | null;
  evidence_type: string | null;
}
interface ClipExtra {
  duration?: number;
  detections?: Detection[];
  speech?: SpeechFlag[];
  card?: {
    about: string | null;
    ad_label: boolean;
    themes: Theme[];
    brands: { name: string; promoted: boolean | null; marked_ad: boolean | null; quote: string | null }[];
  };
}
interface Exported {
  clips: Record<string, ClipExtra>;
  // legate după (platformă, handle): id-urile din baza de statistici diferă de cele din brandfit_app
  profiles: { platform: string; handle: string; bio: string | null; verified: boolean | null }[];
  mentions: { src_platform: string; src_handle: string; handle: string; name: string; clips: number; last_at: string; video_ids: string[] }[];
}

const FILE = join(DATA_DIR, "clips.json");
const data: Exported = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { clips: {}, profiles: [], mentions: [] };
if (!existsSync(FILE)) console.warn("[clips] lipsește .data/clips.json: rulează bash apps/api/scripts/snapshot_box.sh. Până atunci, fără semnale și dreptunghiuri.");

const extraOf = (id: string): ClipExtra => data.clips[id] ?? {};
const profileRow = new Map(data.profiles.map((p) => [`${p.platform}/${p.handle}`, p]));

/** Calea cadrului unei detecții, relativă la rădăcina datelor; media.ts servește doar cadre cunoscute de aici. */
export const framePath = (videoId: string, detectionId: string) => extraOf(videoId).detections?.find((d) => d.id === detectionId)?.frame ?? null;

// ---------------------------------------------------------------------------
// Transcrierea, pe rânduri scurte

interface Line {
  start: number;
  end: number;
  timeEstimated: boolean;
  text: string;
}

const MAX_LINE = 90;

/** Împarte un text lung în propoziții, iar propozițiile prea lungi la virgulă sau la spațiu. */
function pieces(text: string): string[] {
  const out: string[] = [];
  for (const sentence of text.match(/[^.!?…]+[.!?…]*\s*/g) ?? [text]) {
    let rest = sentence.trim();
    while (rest.length > MAX_LINE) {
      const window = rest.slice(0, MAX_LINE);
      const comma = window.lastIndexOf(", ");
      const space = window.lastIndexOf(" ");
      const cut = comma > MAX_LINE / 3 ? comma + 1 : space > 0 ? space : MAX_LINE;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}

function linesOf(v: VideoRow): Line[] {
  const handle = influencerById(v.influencer_id)?.handle;
  const path = join(DATA_DIR, "transcripts", handle ?? "", `${v.id}.json`);
  if (!handle || !existsSync(path)) return [];
  const t = JSON.parse(readFileSync(path, "utf8")) as { segments?: { start: number; end: number; text: string }[] | null };
  const out: Line[] = [];
  for (const s of t.segments ?? []) {
    const parts = pieces(s.text.replace(/\s+/g, " ").trim());
    const total = parts.reduce((n, p) => n + p.length, 0) || 1;
    let at = s.start;
    for (const p of parts) {
      // Whisper dă timpi pe segment (uneori 30 s): în interior, timpul se împarte după numărul de caractere
      const end = at + ((s.end - s.start) * p.length) / total;
      out.push({ start: round(at, 2), end: round(end, 2), timeEstimated: parts.length > 1, text: p });
      at = end;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Semnalele unui clip

type Status = "CONFIRMED" | "QUOTED" | "TO_CHECK";
interface Mark {
  line: number;
  start: number;
  end: number;
  strong: boolean;
  flagId: string;
}
interface Flag {
  id: string;
  category: string;
  source: "VISUAL" | "QUOTE" | "WORD";
  status: Status;
  start: number | null;
  end: number | null;
  timeEstimated: boolean;
  text: string;
  summary: string | null;
  terms: string[];
  weight: number;
  box: number[] | null;
  boxApproximate: boolean;
  frameUrl: string | null;
}

/** Cât de mult urcă un semnal clipul în listă, pe categorii. Categoriile absente sunt doar informative (greutate 0). */
const SEVERITY: Record<string, number> = {
  droguri: 1,
  violenta: 1,
  continut_sexual: 0.9,
  simbol_controversat: 0.9,
  pariuri: 0.8,
  gest_obscen: 0.7,
  controversa: 0.7,
  cascadorii_periculoase: 0.6,
  continut_politic: 0.6,
  limbaj_vulgar: 0.5,
  alcool: 0.5,
  tutun_vape: 0.5,
  afirmatii_medicale: 0.5,
  afirmatii_financiare: 0.5,
};
const CERTAINTY: Record<Status, number> = { CONFIRMED: 1, QUOTED: 0.8, TO_CHECK: 0.25 };
const SPEECH_CATEGORY: Record<string, string> = {
  profanity: "limbaj_vulgar",
  alcohol: "alcool",
  tobacco_vape: "tutun_vape",
  gambling: "pariuri",
  politics: "continut_politic",
};
const weightOf = (category: string, status: Status) => round((SEVERITY[category] ?? 0) * CERTAINTY[status]);

/** Fără diacritice și litere mici, cu aceeași lungime ca textul inițial, ca pozițiile să rămână valabile. */
const fold = (s: string) => Array.from({ length: s.length }, (_, i) => s[i].normalize("NFD")[0].toLowerCase()[0]).join("");
const isWord = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

function wordAt(hay: string, needle: string, from: number, to: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = needle ? hay.indexOf(needle, from) : -1; i >= 0 && i + needle.length <= to; i = hay.indexOf(needle, i + needle.length)) {
    if (!isWord(hay[i - 1]) && !isWord(hay[i + needle.length])) out.push([i, i + needle.length]);
  }
  return out;
}

interface Analysis {
  lines: Line[];
  marks: Mark[];
  flags: Flag[];
  controversy: number;
}

function analyze(v: VideoRow): Analysis {
  const x = extraOf(v.id);
  const flags: Flag[] = [];
  const marks: Mark[] = [];
  const lines = linesOf(v);

  // textul întreg, cu poziția de început a fiecărui rând: un citat poate trece peste mai multe rânduri
  const offsets: number[] = [];
  let all = "";
  for (const l of lines) {
    offsets.push(all.length);
    all += `${l.text} `;
  }
  const folded = fold(all);
  const mark = (from: number, to: number, strong: boolean, flagId: string) => {
    lines.forEach((l, i) => {
      const a = Math.max(from, offsets[i]) - offsets[i];
      const b = Math.min(to, offsets[i] + l.text.length) - offsets[i];
      if (b > a) marks.push({ line: i, start: a, end: b, strong, flagId });
    });
  };
  const lineAt = (pos: number) => lines[Math.max(0, offsets.filter((o) => o <= pos).length - 1)];
  /** Poziția citatului în transcriere; dacă apare de mai multe ori, cea mai apropiată de secunda indicată. */
  const locate = (quote: string, near: number | null): [number, number] | null => {
    const q = fold(quote.replace(/\s+/g, " ").trim());
    let best: [number, number] | null = null;
    for (let i = q ? folded.indexOf(q) : -1; i >= 0; i = folded.indexOf(q, i + 1)) {
      if (!best || (near != null && Math.abs(lineAt(i).start - near) < Math.abs(lineAt(best[0]).start - near))) best = [i, i + q.length];
    }
    return best;
  };

  for (const d of x.detections ?? []) {
    flags.push({
      id: d.id,
      category: d.category,
      source: "VISUAL",
      status: "CONFIRMED",
      start: d.start,
      end: d.end,
      timeEstimated: false,
      text: d.label ?? d.category,
      summary: d.description,
      terms: [],
      weight: weightOf(d.category, "CONFIRMED"),
      box: d.box?.length === 4 ? d.box : null,
      boxApproximate: d.box_source !== "ocr_label",
      frameUrl: d.frame ? `/media/frame/${v.id}/${encodeURIComponent(d.id)}` : null,
    });
  }

  (x.card?.themes ?? []).forEach((t, i) => {
    if (!t.quote) return;
    const status: Status = t.evidence_type === "ambiguu" ? "TO_CHECK" : "QUOTED";
    const id = `${v.id}_q${i}`;
    const hit = t.quote_source === "transcript" ? locate(t.quote, t.quote_sec) : null;
    if (hit) mark(hit[0], hit[1], false, id);
    const line = hit ? lineAt(hit[0]) : null;
    flags.push({
      id,
      category: t.theme,
      source: "QUOTE",
      status,
      start: line?.start ?? t.quote_sec,
      end: hit ? lineAt(hit[1] - 1).end : null,
      timeEstimated: line?.timeEstimated ?? t.quote_sec != null,
      text: t.quote,
      summary: t.summary,
      terms: [],
      weight: weightOf(t.theme, status),
      box: null,
      boxApproximate: false,
      frameUrl: null,
    });
  });

  (x.speech ?? []).forEach((s, i) => {
    const category = SPEECH_CATEGORY[s.category] ?? s.category;
    const id = `${v.id}_w${i}`;
    const hit = locate(s.text, s.start);
    const found = hit ? s.terms.flatMap((t) => wordAt(folded, fold(t), hit[0], hit[1])) : [];
    // același loc, deja citat în fișa clipului: cuvântul se colorează, dar nu se numără de două ori
    const overlaps = (m: Mark) => found.some(([a, b]) => offsets[m.line] + m.start < b && offsets[m.line] + m.end > a);
    const quoted = flags.find((f) => f.source === "QUOTE" && f.category === category && marks.some((m) => m.flagId === f.id && overlaps(m)));
    for (const [a, b] of found) mark(a, b, true, quoted?.id ?? id);
    if (quoted) {
      quoted.terms.push(...s.terms);
      return;
    }
    const line = found.length ? lineAt(found[0][0]) : null;
    flags.push({
      id,
      category,
      source: "WORD",
      status: "TO_CHECK",
      start: line?.start ?? s.start,
      end: line?.end ?? s.end,
      timeEstimated: true,
      text: s.text,
      summary: null,
      terms: s.terms,
      weight: weightOf(category, "TO_CHECK"),
      box: null,
      boxApproximate: false,
      frameUrl: null,
    });
  });

  flags.sort((a, b) => b.weight - a.weight || (a.start ?? 1e9) - (b.start ?? 1e9));
  // cel mult 3 semnale pe categorie: un clip lung cu 20 de înjurături nu trece automat peste o detecție confirmată
  const perCategory = new Map<string, number>();
  let keep = 1;
  for (const f of flags) {
    const n = perCategory.get(f.category) ?? 0;
    perCategory.set(f.category, n + 1);
    if (n < 3) keep *= 1 - f.weight;
  }
  return { lines, marks, flags, controversy: round(1 - keep) };
}

// Semnalele se calculează o dată, la pornire, doar pentru clipurile care au ceva; transcrierea se citește la cerere.
interface Signals {
  flags: Flag[];
  controversy: number;
}
const signals = new Map<string, Signals>();
for (const v of db.videos) {
  const x = extraOf(v.id);
  if (!x.detections?.length && !x.speech?.length && !x.card?.themes.length) continue;
  const { flags, controversy } = analyze(v);
  signals.set(v.id, { flags, controversy });
}
const signalsOf = (id: string): Signals => signals.get(id) ?? { flags: [], controversy: 0 };

/** Semnal confirmat sau citat, care contează la ordonare (fără logo-uri și simboluri religioase). */
const solid = (f: Flag) => f.weight > 0 && f.status !== "TO_CHECK";

/** Câmpurile în plus ale tipului Video. */
export function clipFields(v: VideoRow): Record<string, unknown> {
  const { card, duration } = extraOf(v.id);
  const s = signalsOf(v.id);
  return {
    durationSeconds: duration ?? null,
    coverUrl: `/media/cover/${v.id}`,
    // postările foto au doar sunet, deci nu au clip
    videoUrl: v.url.includes("/photo/") ? null : `/media/video/${v.id}`,
    controversy: s.controversy,
    flags: s.flags,
    transcript: () => {
      const { lines, marks } = analyze(v);
      return lines.map((l, i) => ({ ...l, marks: marks.filter((m) => m.line === i).sort((p, q) => p.start - q.start) }));
    },
    reviewed: !!card,
    // doar textul și aprecierile: numele celor care comentează nu ajung în site
    comments: () => [...(videoById(v.id)?.top_comments ?? [])].sort((a, b) => (b.likes ?? 0) - (a.likes ?? 0)).map((c) => ({ text: c.text, likes: c.likes ?? null })),
    about: card?.about ?? null,
    adLabel: card?.ad_label || v.signals.some((g) => g.evidence_type === "reclama_marcata"),
    brands: (card?.brands ?? []).map((b) => ({ name: b.name, promoted: !!b.promoted, markedAd: !!b.marked_ad, quote: b.quote })),
  };
}

/** Clipurile unui cont, cele mai noi întâi sau cele mai controversate întâi (la egalitate, cele mai noi). */
export function orderedVideos(influencerId: number, order: "RECENT" | "CONTROVERSY", limit: number, offset: number, category?: string | null) {
  const list = category ? videosOf(influencerId).filter((v) => signalsOf(v.id).flags.some((f) => f.category === category && f.weight > 0)) : videosOf(influencerId);
  if (order === "CONTROVERSY") list.sort((a, b) => signalsOf(b.id).controversy - signalsOf(a.id).controversy || b.posted_at.localeCompare(a.posted_at));
  return list.slice(offset, offset + limit);
}

// ---------------------------------------------------------------------------
// Conturile de pe alte rețele, doar cele scrise de creator în bio

const NETWORKS: { network: string; name: RegExp; url: ((h: string) => string) | null }[] = [
  { network: "instagram", name: /(^|[^a-z])(instagram|insta|ig)([^a-z]|$)/i, url: (h) => `https://www.instagram.com/${h}/` },
  { network: "youtube", name: /(^|[^a-z])(youtube|yt)([^a-z]|$)/i, url: null },
  { network: "twitch", name: /(^|[^a-z])twitch([^a-z]|$)/i, url: (h) => `https://www.twitch.tv/${h}` },
  { network: "facebook", name: /(^|[^a-z])(facebook|fb)([^a-z]|$)/i, url: null },
];

export function socialHandles(bio: string | null | undefined) {
  const out: { network: string; value: string; url: string | null }[] = [];
  for (const raw of (bio ?? "").normalize("NFKC").split("\n")) {
    // „YT | IG: @nume” și „insta : nume”: rețelele înainte de două puncte, numele după
    const m = /^([^:]{1,40}):\s*(.+)$/.exec(raw.trim());
    if (!m) continue;
    const value = m[2].replace(/[^\p{L}\p{N}._@ -]/gu, "").trim();
    if (!value) continue;
    const handle = /^@?([a-z0-9._]{3,30})$/i.exec(value)?.[1];
    for (const n of NETWORKS) {
      if (!n.name.test(m[1]) || out.some((o) => o.network === n.network)) continue;
      out.push({ network: n.network, value: handle ? `@${handle}` : value, url: handle && n.url ? n.url(handle.toLowerCase()) : null });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Numele legal: doar introdus de un om, ținut separat de snapshot

const LEGAL_FILE = join(DATA_DIR, "legal_names.json");
const legalNames: Record<string, string> = existsSync(LEGAL_FILE) ? JSON.parse(readFileSync(LEGAL_FILE, "utf8")) : {};

export function setLegalName(influencerId: number, name: string | null) {
  const n = name?.trim();
  if (n && n.length > 120) throw new Error("Numele e prea lung (maxim 120 de caractere).");
  if (n) legalNames[influencerId] = n;
  else delete legalNames[influencerId];
  writeFileSync(LEGAL_FILE, JSON.stringify(legalNames, null, 1));
}

// ---------------------------------------------------------------------------
// Rețeaua unui influencer: conturile urmărite din muchii, plus conturile neurmărite pe care le taguiește

const HALF_LIFE_DAYS = 60;
const recency = (iso: string) => round(0.5 ** (Math.max(0, (Date.now() - Date.parse(iso)) / 86_400_000) / HALF_LIFE_DAYS));

function networkOf(i: InfluencerRow, limit: number, campaignId: number | null, toVideo: (v: VideoRow) => unknown) {
  const videosFor = (ids: string[]) => [...new Set(ids)].slice(0, 5).flatMap((id) => videoById(id) ?? []).map(toVideo);
  const near = db.edges.filter((e) => (e.src_id === i.id || e.dst_id === i.id) && (e.weight >= 0.1 || e.affinity >= 0.1));
  const ids = new Set([i.id, ...near.map((e) => (e.src_id === i.id ? e.dst_id : e.src_id))]);
  // și legăturile dintre vecini, ca grupurile să se vadă; fără sunetele comune dintre ei, care doar încarcă desenul
  const among = db.edges.filter((e) => !near.includes(e) && ids.has(e.src_id) && ids.has(e.dst_id) && e.weight >= 0.1);
  const external = data.mentions.filter((m) => m.src_platform === i.platform && m.src_handle === i.handle && !EXCLUDED.has(m.handle.toLowerCase())).sort((a, b) => b.clips - a.clips || b.last_at.localeCompare(a.last_at));
  const shown = external.slice(0, Math.max(0, limit));

  const monitoredLinks = [...near, ...among].map((e) => {
    const n = (k: string) => Number((e.breakdown as Record<string, unknown>)[k] ?? 0);
    const collaborations = n("co_appearance") + n("duet_stitch");
    const mentions = n("mention");
    const evidence = db.interactions
      .filter((x) => (x.src_id === e.src_id && x.dst_id === e.dst_id) || (x.src_id === e.dst_id && x.dst_id === e.src_id))
      .sort((a, b) => Number(a.type.startsWith("shared")) - Number(b.type.startsWith("shared")) || b.ts.localeCompare(a.ts));
    return {
      source: String(e.src_id),
      target: String(e.dst_id),
      kind: collaborations ? "COLLABORATION" : mentions ? "MENTION" : "SOUND",
      collaborations,
      mentions,
      sharedSounds: n("shared_sound"),
      weight: e.weight || e.affinity,
      lastAt: evidence[0]?.ts ?? null,
      penalizing: campaignId ? isPenalizing(campaignId, e.src_id, e.dst_id) : false,
      videos: () => videosFor(evidence.map((x) => x.video_id)),
    };
  });
  const externalLinks = shown.map((m) => ({
    source: String(i.id),
    target: `@${m.handle}`,
    kind: "MENTION",
    collaborations: 0,
    mentions: m.clips,
    sharedSounds: 0,
    weight: recency(m.last_at),
    lastAt: m.last_at,
    penalizing: false,
    videos: () => videosFor(m.video_ids),
  }));
  return {
    nodes: [
      ...[...ids].map((id) => influencerById(id)!).map((x) => ({ id: String(x.id), handle: x.handle, displayName: x.display_name, monitored: x.tracked, followers: x.followers })),
      ...shown.map((m) => ({ id: `@${m.handle}`, handle: m.handle, displayName: m.name, monitored: false, followers: null })),
    ],
    links: [...monitoredLinks, ...externalLinks],
    unmonitoredTotal: external.length,
  };
}

/** Câmpurile în plus ale tipului Influencer. */
export function influencerFields(i: InfluencerRow, toVideo: (v: VideoRow) => unknown): Record<string, unknown> {
  const p = profileRow.get(`${i.platform}/${i.handle}`);
  return {
    bio: p?.bio?.trim() || null,
    verified: !!p?.verified,
    legalName: legalNames[i.id] ?? null,
    socialHandles: () => socialHandles(p?.bio),
    reviewedClips: () => videosOf(i.id).filter((v) => extraOf(v.id).card).length,
    flaggedClips: () => videosOf(i.id).filter((v) => signalsOf(v.id).flags.some(solid)).length,
    flagCounts: () => {
      const m = new Map<string, { category: string; clips: number; toCheck: number }>();
      for (const v of videosOf(i.id)) {
        const flags = signalsOf(v.id).flags.filter((f) => f.weight > 0);
        for (const category of new Set(flags.map((f) => f.category))) {
          const c = m.get(category) ?? { category, clips: 0, toCheck: 0 };
          if (flags.some((f) => f.category === category && solid(f))) c.clips++;
          else c.toCheck++;
          m.set(category, c);
        }
      }
      return [...m.values()].sort((a, b) => b.clips - a.clips || b.toCheck - a.toCheck);
    },
    network: ({ limit, campaignId }: { limit: number; campaignId?: string | null }) => networkOf(i, limit, campaignId ? Number(campaignId) : null, toVideo),
  };
}
