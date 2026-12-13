// Potrivirea creator–campanie cu modelul: în locul potrivirii de cuvinte dintre cerință și dosar (scoring.ts),
// Claude citește fișa fiecărui creator (dosar, metrici, semnale, clipuri recente, comentarii) și dă, per criteriu llm
// din brief, un match 0–1 cu motivul, plus potrivirea publicului aparent cu publicul țintă.
// Rezultatele se păstrează în DATA_DIR/fits.json, ca site-ul public cu PROTO_LLM=off să le folosească.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { backgroundOf } from "./clipSearch";
import type { CampaignRow } from "./data";
import { ask, modelFor } from "./llm";
import { DATA_DIR } from "./paths";
import { criterionById, db, entryOf, influencerById, nowIso, processedCount, videoById, videosOf } from "./store";

export interface CreatorFit {
  criteria: Record<string, { match: number; reason: string; video_ids: string[] }>;
  audience: { match: number; reason: string; evidence: string } | null;
}

/** Crește la orice schimbare a promptului sau a schemei: rezultatele vechi nu se mai refolosesc. */
const PROMPT_VERSION = 2;
const FILE = join(DATA_DIR, "fits.json");
// loturi mici, în paralel: timpul unei campanii e dat de cât text scrie modelul într-un apel
const BATCH = 3;
const CARD_MAX = 3500;

// ---------------------------------------------------------------------------
// Fișa creatorului

/** Bio-ul și rezumatul pe clip din .data/clips.json (export_clips.py). Citit aici, nu din clips.ts, care depinde de scoring. */
interface ClipsExport {
  clips: Record<string, { card?: { about: string | null } }>;
  profiles: { platform: string; handle: string; bio: string | null }[];
}
let clipsExport: ClipsExport | null = null;
function clipsData(): ClipsExport {
  if (!clipsExport) {
    const p = join(DATA_DIR, "clips.json");
    clipsExport = existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as ClipsExport) : { clips: {}, profiles: [] };
  }
  return clipsExport;
}

const fmtK = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n)));
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const oneLine = (s: string, max: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const itemsOf = (criterionId: string, influencerId: number) =>
  ((entryOf(influencerId, criterionId)?.value as { items?: { name: string; count: number }[] } | null)?.items ?? []);
const hasInfo = (criterionId: string, influencerId: number) => {
  const e = entryOf(influencerId, criterionId);
  return !!e && e.status === "are_informatii" && e.evidence.length > 0;
};
const percentileOf = (criterionId: string, influencerId: number) =>
  (entryOf(influencerId, criterionId)?.value as { percentile?: number } | null)?.percentile;

/** Fără contacte (e-mail, telefon) în bio: nu ajută la potrivire. */
const cleanBio = (bio: string) =>
  oneLine(
    bio
      .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "")
      .replace(/\+?\d[\d .-]{7,}\d/g, ""),
    220,
  );

/** O linie de dosar: lista cu numărul de clipuri sau rezumatul text; nimic dacă nu sunt informații. */
function dossierLine(influencerId: number, criterionId: string, label: string, maxItems = 8, maxLen = 320): string | null {
  if (!hasInfo(criterionId, influencerId)) return null;
  const c = criterionById(criterionId);
  if (c?.type === "list") {
    const items = itemsOf(criterionId, influencerId);
    if (!items.length) return null;
    const shown = items.slice(0, maxItems).map((i) => `${i.name} (${i.count})`);
    const more = items.length > maxItems ? `, și încă ${items.length - maxItems}` : "";
    return oneLine(`${label}: ${shown.join(", ")}${more}`, maxLen);
  }
  const summary = entryOf(influencerId, criterionId)?.summary;
  return summary ? oneLine(`${label}: ${summary}`, maxLen) : null;
}

/**
 * Fișa text compactă a creatorului (max ~3.500 de caractere), din tot ce știe store-ul: profil, dosar, metrici,
 * semnalele găsite la verificarea de fond, ultimele clipuri și cele mai apreciate comentarii recente.
 * Comentariile sunt ale publicului: din ele modelul estimează publicul aparent.
 */
export function creatorCard(influencerId: number): string {
  const inf = influencerById(influencerId);
  if (!inf) return "";
  const n = processedCount(influencerId);
  const recent = videosOf(influencerId, { processedOnly: true });
  const lines: string[] = [];

  const name = inf.display_name && inf.display_name !== inf.handle ? ` (${inf.display_name})` : "";
  lines.push(`CREATOR ${inf.id} · @${inf.handle}${name} · ${inf.platform} · ${inf.followers != null ? `${fmtK(inf.followers)} followeri` : "followeri necunoscuți"} · ${n} clipuri în set`);
  const bio = clipsData().profiles.find((p) => p.platform === inf.platform && p.handle === inf.handle)?.bio;
  if (bio?.trim()) lines.push(`Bio: ${cleanBio(bio)}`);

  // metrici (criteriile calculate), cu percentila între conturile din set
  const m = db.metrics.get(influencerId);
  if (m) {
    const p = (id: string) => {
      const x = percentileOf(id, influencerId);
      return x == null ? "" : ` (percentila ${x.toFixed(2)})`;
    };
    lines.push(
      [
        `Metrici: mediana views ${fmtK(m.medianViews)}`,
        `engagement rate ${pct(m.engagementRate)}${p("performanta")}`,
        `views ultimele 10 clipuri ${m.growth >= 0 ? "+" : ""}${pct(m.growth)} față de cele 10 dinainte`,
        `${m.postsPerWeek.toFixed(1)} clipuri/săptămână`,
        m.anomalyScore >= 0.4 ? `anomalii de engagement: scor ${m.anomalyScore.toFixed(2)} (de verificat)` : `fără anomalii notabile de engagement (scor ${m.anomalyScore.toFixed(2)})`,
      ].join(" · "),
    );
  }

  // dosarul (criteriile llm), cu numărul de clipuri în care apare fiecare element
  const dossier = [
    dossierLine(influencerId, "nisa_teme", "Teme (nr. clipuri)", 10),
    dossierLine(influencerId, "format_stil", "Format și stil"),
    dossierLine(influencerId, "ton_limbaj", "Ton și limbaj"),
    dossierLine(influencerId, "colaborari_comerciale", "Branduri promovate sau afișate (nr. clipuri)", 10),
    dossierLine(influencerId, "valori_asumate", "Valori asumate", 5),
    dossierLine(influencerId, "limba_piata", "Limbă și piață", 5),
    dossierLine(influencerId, "reactia_audientei", "Reacția audienței"),
  ].filter((x): x is string => !!x);
  lines.push(...(dossier.length ? dossier : ["Dosar: fără informații extrase din clipuri."]));

  // hashtag-urile frecvente din ultimele 30 de clipuri: nișa principală, dincolo de clipurile din dosar
  const tags = new Map<string, number>();
  for (const v of recent.slice(0, 30)) {
    for (const t of new Set((v.caption.toLowerCase().match(/#[\p{L}\p{N}_]+/gu) ?? []).filter((t) => !/^#(fyp|foryou|foryoupage|fy|viral|xyzbca|trending|tiktok|pentrutine|fypage|fypシ)$/.test(t)))) {
      tags.set(t, (tags.get(t) ?? 0) + 1);
    }
  }
  const topTags = [...tags].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).slice(0, 12);
  if (topTags.length) lines.push(`Hashtag-uri frecvente (ultimele ${Math.min(30, recent.length)} clipuri): ${topTags.map(([t, c]) => `${t} (${c})`).join(", ")}`);

  // semnalele standard găsite la verificarea de fond, doar din dovezi confirmate: o potrivire „ambiguu” e doar un cuvânt
  // găsit („absolut” pentru alcool) și ar ajunge în fit și în rezumat ca fapt despre creator
  const bg = backgroundOf(influencerId);
  const flags = bg.items
    .filter((i) => i.source === "standard" && i.search && i.search.status !== "declined")
    .map((i) => ({ label: i.label, n: i.search!.matches.filter((m) => m.evidence_type !== "ambiguu").length }))
    .filter((f) => f.n > 0)
    .map((f) => `${f.label} (${f.n} ${f.n === 1 ? "clip" : "clipuri"})`);
  lines.push(flags.length ? `Semnale găsite: ${flags.join(", ")}` : "Semnale găsite: niciunul dintre semnalele standard.");

  const head = lines.join("\n");

  // ultimele clipuri: descrierea și rezumatul clipului, cu video_id ca modelul să le poată cita
  const extra = clipsData().clips;
  const clipLines = recent.slice(0, 8).map((v) => {
    const about = extra[v.id]?.card?.about;
    const caption = oneLine(v.caption || "(fără descriere)", 120);
    return `- [${v.id}] ${v.posted_at.slice(0, 10)}, ${fmtK(v.metrics.views)} views: ${caption}${about ? ` — ${oneLine(about, 110)}` : ""}`;
  });

  // cele mai apreciate comentarii din clipurile recente (publicul aparent)
  const seen = new Set<string>();
  const comments = recent
    .slice(0, 12)
    .flatMap((v) => v.top_comments)
    .filter((c) => c.text.trim().length >= 3)
    .sort((a, b) => (b.likes ?? 0) - (a.likes ?? 0))
    .filter((c) => {
      const k = c.text.trim().toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 15)
    .map((c) => `„${oneLine(c.text, 110)}” (${c.likes ?? 0})`);

  // bugetul: antetul și dosarul întregi; comentariile își păstrează ~800 de caractere (din ele se estimează publicul),
  // clipurile recente iau restul
  const block = (title: string, items: string[], budget: number) => {
    let out = `\n${title}`;
    for (const it of items) {
      if (out.length + it.length + 1 > budget) break;
      out += `\n${it}`;
    }
    return out.includes("\n", 1) ? out : "";
  };
  const commentsBlock = block("Comentarii apreciate din clipurile recente (like-uri):", comments, Math.min(800, Math.max(0, CARD_MAX - head.length - 600)));
  const clipsBlock = block("Clipuri recente:", clipLines, CARD_MAX - head.length - commentsBlock.length);
  return `${head}${clipsBlock}${commentsBlock}`.slice(0, CARD_MAX);
}

// ---------------------------------------------------------------------------
// Persistența: fits.json = { [cheia cerințelor]: { [influencer_id]: { card, fit, at } } }

interface StoredFit {
  /** hash-ul fișei din care s-a calculat; altă fișă (clipuri noi) = se recalculează */
  card: string;
  fit: CreatorFit;
  at: string;
}
type FitsFile = Record<string, Record<string, StoredFit>>;

const fits: FitsFile = (() => {
  try {
    return existsSync(FILE) ? (JSON.parse(readFileSync(FILE, "utf8")) as FitsFile) : {};
  } catch (e) {
    console.error(`[fit] fits.json ilizibil, pornesc fără: ${(e as Error).message}`);
    return {};
  }
})();

function saveFits() {
  // scriere atomică: site-ul public îl citește la pornire, un fișier scris pe jumătate l-ar pierde
  writeFileSync(`${FILE}.tmp`, JSON.stringify(fits));
  renameSync(`${FILE}.tmp`, FILE);
}

const hash = (x: unknown) => createHash("sha256").update(typeof x === "string" ? x : JSON.stringify(x)).digest("hex").slice(0, 16);

interface AudienceSpec {
  age_range: string | null;
  gender: string | null;
  interests: string[];
  countries: string[];
}

/** Câmpurile noi din ParsedBrief (gender, interests) sunt opționale: campaniile vechi nu le au. */
function audienceOf(c: CampaignRow): AudienceSpec | null {
  const a = (c.parsed.audience ?? {}) as { age_range?: string | null; gender?: string | null; interests?: string[] | null; countries?: string[] | null };
  const spec: AudienceSpec = {
    age_range: a.age_range?.trim() || null,
    gender: a.gender && a.gender !== "mixt" ? a.gender : null,
    interests: (a.interests ?? []).map((x) => x.trim()).filter(Boolean),
    countries: a.countries ?? [],
  };
  // brief-ul cere un public doar dacă spune vârsta, genul sau interesele; țara și limba le acoperă limba_piata
  return spec.age_range || spec.gender || spec.interests.length ? spec : null;
}

/** Criteriile llm cerute, în ordinea din brief (fără duplicate). */
function llmRequired(c: CampaignRow) {
  const seen = new Set<string>();
  return c.parsed.required.filter((r) => {
    if (criterionById(r.criterion_id)?.source !== "llm" || seen.has(r.criterion_id)) return false;
    seen.add(r.criterion_id);
    return true;
  });
}

const keyMemo = new Map<string, string>();
/** Cheia rezultatelor: aceleași cerințe llm + același public + aceeași versiune a promptului = aceleași fit-uri. */
function keyOf(c: CampaignRow): string | null {
  const req = llmRequired(c)
    .map((r) => [r.criterion_id, r.desired.trim()])
    .sort((a, b) => a[0].localeCompare(b[0]));
  const audience = audienceOf(c);
  if (!req.length && !audience) return null;
  const raw = JSON.stringify({ v: PROMPT_VERSION, req, audience });
  let k = keyMemo.get(raw);
  if (!k) keyMemo.set(raw, (k = hash(raw)));
  return k;
}

/** Fit-ul calculat pentru creator în campanie, din memorie (încărcat din fits.json la pornire). null = încă necalculat. */
export function fitOf(campaignId: number, influencerId: number): CreatorFit | null {
  const c = db.campaigns.find((x) => x.id === campaignId);
  if (!c) return null;
  const key = keyOf(c);
  return key ? (fits[key]?.[String(influencerId)]?.fit ?? null) : null;
}

// ---------------------------------------------------------------------------
// Apelul la model

const SYSTEM = `Evaluezi cât de potriviți sunt creatori TikTok din România pentru o campanie de brand. Primești criteriile cerute de brand, eventual publicul țintă, și fișele creatorilor: dosarul construit din clipurile lor, metrici, semnale găsite, descrierile clipurilor recente și comentarii ale publicului.
Reguli:
1. Pentru fiecare creator și fiecare criteriu cerut dai "match" între 0 și 1 și "reason": o singură propoziție scurtă în română (cel mult 15 cuvinte), cu fapte concrete din fișă (teme cu numărul de clipuri, hashtag-uri, branduri, formate, citate scurte). Nu inventezi nimic ce nu e în fișă.
2. Calibrare: 0.9 sau mai mult doar dacă nișa principală a creatorului (majoritatea clipurilor) e exact cea cerută; 0.5–0.7 dacă cerința e o nișă secundară, prezentă în câteva clipuri; 0.3–0.4 dacă apare doar tangențial; 0.2 sau mai puțin dacă nu se potrivește. Dacă fișa nu are informații pentru criteriu, 0.3 și spui asta în motiv. Folosește toată scala; nu da tuturor aceeași valoare.
3. Judeci după sens, nu după cuvinte, și în română, și în engleză: „fashion” = „modă”, „outfit”, „haul”, „streetwear”; „beauty” = „frumusețe”, „makeup”, „skincare” = „îngrijirea pielii”, „rutină de seară” etc.
4. "video_ids": cel mult 2, doar id-uri de clipuri care apar între parantezele drepte din fișa ACELUI creator și susțin motivul; altfel listă goală.
5. Publicul ("audience", doar dacă se cere): estimezi publicul APARENT din comentarii și din conținut (cum scriu cei care comentează, ce întreabă, la ce se raportează: școală, facultate, job, copii; ce interese arată), nu din persoana creatorului. Compari cu publicul țintă al brandului. "reason" e o propoziție care spune că e o estimare din comentarii și conținut. "evidence" = un citat scurt, copiat exact dintr-un comentariu din fișă, care susține estimarea; "" dacă nu există. Fără semnale clare: match 0.4.
6. Nu deduci și nu scrii nimic despre vârsta, orientarea sexuală, etnia, religia sau sănătatea creatorului. Despre public vorbești doar ca estimare, fără a eticheta persoane.
7. Semnalele de risc (alcool, pariuri, controverse) se evaluează separat de brand; nu le scazi din match decât dacă un criteriu cerut le privește direct (de ex. un ton potrivit pentru familie).
8. Răspunzi pentru fiecare creator primit, cu același "influencer_id", și pentru fiecare criteriu cerut, cu același "criterion_id".`;

const AUDIENCE_SCHEMA = {
  type: "object",
  properties: { match: { type: "number" }, reason: { type: "string" }, evidence: { type: "string" } },
  required: ["match", "reason", "evidence"],
  additionalProperties: false,
};

function schemaOf(criterionIds: string[], withAudience: boolean) {
  return {
    type: "object",
    properties: {
      creators: {
        type: "array",
        items: {
          type: "object",
          properties: {
            influencer_id: { type: "integer" },
            criteria: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  criterion_id: { type: "string", enum: criterionIds },
                  match: { type: "number" },
                  reason: { type: "string" },
                  video_ids: { type: "array", items: { type: "string" } },
                },
                required: ["criterion_id", "match", "reason", "video_ids"],
                additionalProperties: false,
              },
            },
            ...(withAudience ? { audience: AUDIENCE_SCHEMA } : {}),
          },
          required: ["influencer_id", "criteria", ...(withAudience ? ["audience"] : [])],
          additionalProperties: false,
        },
      },
    },
    required: ["creators"],
    additionalProperties: false,
  };
}

const FitResult = z.object({
  creators: z.array(
    z.object({
      influencer_id: z.number(),
      criteria: z.array(z.object({ criterion_id: z.string(), match: z.number(), reason: z.string(), video_ids: z.array(z.string()) })),
      audience: z.object({ match: z.number(), reason: z.string(), evidence: z.string() }).optional(),
    }),
  ),
});

const clamp01 = (x: number) => Math.round(Math.max(0, Math.min(1, x)) * 100) / 100;

function requestText(c: CampaignRow, audience: AudienceSpec | null) {
  const req = llmRequired(c).map((r) => `- ${r.criterion_id} (${criterionById(r.criterion_id)?.name}): ${r.desired.trim()}`);
  const parts = [`CRITERII CERUTE\n${req.length ? req.join("\n") : "(niciun criteriu llm; doar publicul)"}`];
  if (audience) {
    const a = [
      audience.age_range ? `vârstă ${audience.age_range}` : null,
      audience.gender ? `gen ${audience.gender}` : null,
      audience.interests.length ? `interese: ${audience.interests.join(", ")}` : null,
      audience.countries.length ? `țări: ${audience.countries.join(", ")}` : null,
    ].filter(Boolean);
    parts.push(`PUBLIC ȚINTĂ AL BRANDULUI\n${a.join("; ")}`);
  }
  return parts.join("\n\n");
}

/** Un lot de fișe la model; întoarce fit-urile valide, pe influencer_id. Creatorii lipsă din răspuns rămân necalculați. */
async function askBatch(c: CampaignRow, audience: AudienceSpec | null, batch: { id: number; card: string }[]) {
  const criterionIds = llmRequired(c).map((r) => r.criterion_id);
  const prompt = `${requestText(c, audience)}\n\nFIȘE\n\n${batch.map((b) => b.card).join("\n\n")}`;
  const r = await ask("fit", SYSTEM, prompt, schemaOf(criterionIds.length ? criterionIds : ["-"], !!audience), (x) => FitResult.parse(x));
  const out = new Map<number, CreatorFit>();
  for (const b of batch) {
    const got = r.creators.find((x) => x.influencer_id === b.id);
    if (!got) continue;
    const criteria: CreatorFit["criteria"] = {};
    for (const cr of got.criteria) {
      if (!criterionIds.includes(cr.criterion_id) || criteria[cr.criterion_id]) continue;
      criteria[cr.criterion_id] = {
        match: clamp01(cr.match),
        reason: cr.reason.trim(),
        // doar clipuri reale ale acestui creator
        video_ids: [...new Set(cr.video_ids)].filter((id) => videoById(id)?.influencer_id === b.id).slice(0, 6),
      };
    }
    // un răspuns căruia îi lipsesc criterii nu se păstrează: se recalculează data viitoare
    if (criterionIds.some((id) => !criteria[id])) continue;
    out.set(b.id, {
      criteria,
      audience: audience && got.audience ? { match: clamp01(got.audience.match), reason: got.audience.reason.trim(), evidence: got.audience.evidence.trim() } : null,
    });
  }
  return out;
}

const running = new Map<string, Promise<void>>();

/**
 * Calculează cu modelul fit-ul creatorilor analizați ai campaniei (fără cei excluși; doar cei incluși, dacă lista
 * există), în loturi de câte 5 fișe, în paralel cât permite llm.ts. Creatorii deja calculați din aceeași fișă se
 * sar. Cu modelul oprit nu face nimic: fitOf citește ce s-a calculat înainte.
 */
export async function computeFits(c: CampaignRow, onProgress?: (done: number, total: number) => void, only?: number[] | null): Promise<void> {
  if (!modelFor("fit")) return;
  const key = keyOf(c);
  if (!key) {
    onProgress?.(0, 0);
    return;
  }
  const prev = running.get(`${c.id}|${key}`);
  if (prev) return prev;
  const p = (async () => {
    const excluded = new Set(c.excluded_influencers ?? []);
    const included = c.included_influencers?.length ? new Set(c.included_influencers) : null;
    // `only` = candidații aleși de cod după nișă (nicheCandidates): ceilalți nu au nimic pe temă și nu merită un apel
    const pick = only ? new Set(only) : null;
    const creators = db.influencers.filter((i) => i.is_analyzed && !excluded.has(i.id) && (!included || included.has(i.id)) && (!pick || pick.has(i.id)));
    const audience = audienceOf(c);
    const stored = (fits[key] ??= {});
    const todo = creators
      .map((i) => ({ id: i.id, card: creatorCard(i.id) }))
      .filter((x) => stored[String(x.id)]?.card !== hash(x.card));
    const total = creators.length;
    let done = total - todo.length;
    onProgress?.(done, total);
    const batches: (typeof todo)[] = [];
    for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
    await Promise.all(
      batches.map(async (batch) => {
        try {
          const got = await askBatch(c, audience, batch);
          for (const b of batch) {
            const fit = got.get(b.id);
            if (fit) stored[String(b.id)] = { card: hash(b.card), fit, at: nowIso() };
          }
          if (got.size) saveFits();
          if (got.size < batch.length) console.error(`[fit] campania ${c.id}: ${batch.length - got.size} creatori fără răspuns complet în lot`);
        } catch (e) {
          console.error(`[fit] lot eșuat pentru campania ${c.id}: ${(e as Error).message}`);
        }
        done += batch.length;
        onProgress?.(done, total);
      }),
    );
  })().finally(() => running.delete(`${c.id}|${key}`));
  running.set(`${c.id}|${key}`, p);
  return p;
}
