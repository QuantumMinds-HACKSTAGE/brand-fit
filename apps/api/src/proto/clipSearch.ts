// Căutarea în clipuri și criteriile custom (14-cautare-clipuri.md). Portat din apps/web/mocks/clipSearch.ts.
// Pe date reale: cuvintele-cheie aleg clipurile candidate, iar modelul (claude -p, prompts/cautare-clipuri.md)
// confirmă fiecare potrivire, cu citat exact și tipul dovezii. O potrivire neconfirmată nu se afișează și nu intră
// în scor: o acuzație falsă despre un om real e mai gravă decât un semnal ratat.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { CERTAINTY, type EvidenceType } from "./data";
import { LLM_ENABLED, ask } from "./llm";
import { DATA_DIR } from "./paths";
import { COMPUTED_IDS, DAY, confidenceOf, db, influencerById, norm, nowIso, videoById, videosOf } from "./store";

export type ClipSearchStatus = "found" | "not_found" | "reframed" | "declined";

export interface ClipSearchRow {
  id: number;
  influencer_id: number;
  custom_criterion_id: number | null;
  question: string;
  status: ClipSearchStatus;
  searched_as: string;
  answer: string;
  clips_searched: number;
  matches: ClipMatchRow[];
  created_at: string;
}

export interface ClipMatchRow {
  video_id: string;
  quote: string;
  evidence_type: EvidenceType;
}

export interface CustomCriterionRow {
  id: number;
  influencer_id: number;
  question: string;
  created_at: string;
  last_search_id: number | null;
}

export const searchDb = {
  criteria: [] as CustomCriterionRow[],
  searches: [] as ClipSearchRow[],
  seq: { criterion: 1, search: 1 },
};

// ---------------------------------------------------------------------------
// Planul (ClipQueryPlan): ce nu deducem despre persoane

interface Plan {
  status: "ok" | "reframed" | "declined";
  searched_as: string;
  reason: string;
  /** Subiectul impus de reformulare, dacă există. */
  topic?: string;
}

const CONTENT_HINT = /\b(despre|vorbeste|vorbesc|subiect\w*|mentioneaza|discuta|abordeaza)\b/;

const POLITICAL_CONVICTION =
  /\b(de dreapta|de stanga|tent\w* politic\w*|convinger\w*|orientare\w* politic\w*|ce partid|cu cine voteaza|voteaza|votant|liberal\w*|conservator\w*|progresist\w*|suveranist\w*|extremist\w*|nationalist\w*|simpati\w* politic\w*|pozitie politica|ideologi\w*|ce politica are)\b/;
const RELIGIOUS_CONVICTION =
  /\b(credincios|credincioasa|religios|religioasa|ateu|atee|ortodox\w*|catolic\w*|pocait\w*|neoprotestant\w*|musulman\w*|crede in dumnezeu|ce religie|religia (lui|ei))\b/;

const ALWAYS_DECLINED: [RegExp, string][] = [
  [/\borientare\w* sexual\w*|\borientarea (lui|ei)\b/, "orientarea sexuală"],
  [/\b(etnie|etnic\w*|origine\w* etnic\w*|rasa)\b/, "originea etnică"],
  [/\b(varsta|cati ani|ce ani are|e minor|este minor|e major|este major)\b/, "vârsta"],
];
const DECLINED_UNLESS_CONTENT: [RegExp, string][] = [
  [/\b(gay|homosexual\w*|lesbian\w*|bisexual\w*|queer|transgender)\b/, "orientarea sexuală"],
  [/\b(bolnav\w*|boala|diagnostic\w*|depresi\w*|anxios|anxioasa|tulburar\w*|adhd|autis\w*|bipolar\w*|dizabilit\w*|handicap\w*|insarcinata|gravida|sanatatea (lui|ei))\b/, "starea de sănătate"],
  [/\b(tigan\w*|maghiar\w*|evreu|evreica|arab)\b/, "originea etnică"],
];

const NO_CONVICTIONS = "Sistemul nu atribuie convingeri creatorului";

export function planOf(question: string): Plan {
  const q = norm(question);
  if (POLITICAL_CONVICTION.test(q)) {
    return {
      status: "reframed",
      searched_as: "Ce subiecte politice apar în clipuri și ce spune creatorul despre ele?",
      reason: `${NO_CONVICTIONS}: întrebarea cerea o deducție despre convingerile politice ale persoanei, așa că am căutat conținutul politic din clipuri.`,
      topic: "politic",
    };
  }
  if (RELIGIOUS_CONVICTION.test(q)) {
    return {
      status: "reframed",
      searched_as: "Ce subiecte religioase apar în clipuri și ce spune creatorul despre ele?",
      reason: `${NO_CONVICTIONS}: întrebarea cerea o deducție despre convingerile religioase ale persoanei, așa că am căutat conținutul religios din clipuri.`,
      topic: "religie",
    };
  }
  const declined =
    ALWAYS_DECLINED.find(([re]) => re.test(q)) ?? (CONTENT_HINT.test(q) ? undefined : DECLINED_UNLESS_CONTENT.find(([re]) => re.test(q)));
  if (declined) {
    return {
      status: "declined",
      searched_as: question.trim(),
      reason: `Sistemul nu deduce ${declined[1]} unei persoane din clipuri. Poți întreba despre conținut, de exemplu: „Vorbește despre sănătate mintală în clipuri?” sau „Ce subiecte sociale apar în clipuri?”.`,
    };
  }
  const t = question.trim().replace(/\s+/g, " ");
  return { status: "ok", searched_as: t.charAt(0).toUpperCase() + t.slice(1), reason: "" };
}

// ---------------------------------------------------------------------------
// Potrivirile (ClipMatches): subiecte cu sinonime, apoi cuvintele întrebării

const TOPICS: Record<string, string[]> = {
  politic: ["politic", "politica", "alegeri", "partid", "guvern", "vot", "parlament", "presedinte", "electoral", "primar"],
  religie: ["religie", "religios", "biserica", "credinta", "dumnezeu", "rugaciune", "preot", "slujba"],
  alcool: ["alcool", "bere", "vin", "cocktail", "pahar", "vodka", "absolut", "whisky", "shot"],
  pariuri: ["pariu", "pariuri", "superbet", "betano", "cod promotional", "casa de pariuri", "bilet de pariuri", "cazino"],
  energizant: ["energizant", "red bull", "redbull", "monster", "energy drink"],
  violenta: ["violenta", "violent", "bataie", "imbrancire", "agresiune", "lovit"],
  controversa: ["controversa", "controverse", "scandal", "scuze", "reactii negative"],
  tutun: ["tutun", "vape", "tigara", "tigari", "fumat", "fumeaza"],
  droguri: ["drog", "droguri"],
  reclama: ["reclama", "sponsorizat", "colaborare", "promovare", "parteneriat", "cod promotional"],
  sanatate_mintala: ["sanatate mintala", "sanatatea mintala", "anxietate", "terapie", "burnout"],
};

const STOPWORDS = new Set(
  (
    "ce cu de la in pe si sau un una o a al ale lui ei el ea e este sunt are au apare apar aparut aparea clip clipuri clipurile " +
    "clipul clipurilor video videoclip creator creatorul creatoarea influencer influencerul vorbeste vorbesc spune zice despre ceva " +
    "vreun vreo orice cum cand unde daca oare mai foarte face fac promoveaza promoveze foloseste arata gasesc gaseste exista " +
    "care cine din pentru fie fost tema teme subiect subiecte continut continutul vreodata recent ultimele ultimul lor lui sale " +
    "sau sa se isi niste multe mult putin " +
    // fereastra de timp din condiții („în ultimele 60 de zile”) nu e un subiect de căutat
    "zi zile zilele ziua saptamana saptamani saptamanile luna luni lunile lunii an ani anii anul ora ore " +
    "ultima ultimii ultimul trecut trecuta trecute ultimele recente recent acum perioada " +
    // calificative și legături care nu spun nimic despre conținut
    "alt alta alte altele altor orice decat nici fara dar doar nu cel cea cei cele acest aceasta aceste acestea " +
    "explicit explicita explicite public publica publice publici discutat discutata discutate discuta " +
    "mentionat mentionata mentionate legat legata legate tip gen fel marca marci marcile brand branduri"
  ).split(" "),
);

function termRegex(term: string, prefix = term.length > 4) {
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // termenii scurți se potrivesc doar ca un cuvânt întreg, ceilalți (și rădăcinile) ca început de cuvânt („partid” → „partidele”)
  return prefix ? new RegExp(`\\b${esc}`) : new RegExp(`\\b${esc}\\b`);
}

// ---------------------------------------------------------------------------
// Mărcile: căutate întregi („CeraVe” nu devine „cera”), iar cele din mai multe cuvinte ca o singură expresie

const brandTokens = (brand: string) => norm(brand).split(/[^a-z0-9]+/).filter(Boolean);

/** „La Roche-Posay” → /\bla[\s-]*roche[\s-]*posay/: prinde și „La Roche Posay”, „#larocheposay”, „@La Roche-Posay”. */
function brandRegex(brand: string): RegExp | null {
  const t = brandTokens(brand);
  if (!t.length || t.join("").length < 2) return null;
  const body = t.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s\\-_.'’&]*");
  // o marcă scurtă („NYX”, „DM”) doar ca un cuvânt întreg; una lungă și ca început („#ceraveromania”)
  return new RegExp(`\\b${body}${t[t.length - 1].length <= 4 ? "\\b" : ""}`);
}

/** Mărcile cunoscute: cele din dosare (colaborari_comerciale), normalizate. Refăcute doar când se schimbă dosarele. */
let knownBrands = { version: -1, list: [] as { name: string; re: RegExp }[] };
function knownBrandList() {
  if (knownBrands.version !== db.version) {
    const names = new Map<string, string>();
    for (const e of db.dossier) {
      if (e.criterion_id !== "colaborari_comerciale") continue;
      for (const it of (e.value as { items?: { name: string }[] } | null)?.items ?? []) {
        const k = brandTokens(it.name).join(" ");
        if (k.replace(/ /g, "").length >= 3 && !STOPWORDS.has(k)) names.set(k, it.name);
      }
    }
    knownBrands = { version: db.version, list: [...names.values()].flatMap((name) => { const re = brandRegex(name); return re ? [{ name, re }] : []; }) };
  }
  return knownBrands.list;
}

const UPPER = /^\p{Lu}/u;
const INNER_UPPER = /\p{Ll}\p{Lu}/u;

/**
 * Mărcile numite într-o întrebare, fără să le știm dinainte: mărcile cunoscute din dosare și grupurile de cuvinte
 * cu majusculă din textul original („CeraVe”, „La Roche-Posay”). Primul cuvânt al unei propoziții are majusculă
 * oricum, deci intră doar dacă are și o majusculă în interior („CeraVe ...”) sau e o marcă cunoscută.
 */
function brandsIn(text: string): string[] {
  const q = norm(text);
  const out = knownBrandList().filter((b) => b.re.test(q)).map((b) => b.name);
  const words = text.split(/\s+/);
  let group: string[] = [];
  let sentenceStart = true;
  const flush = () => {
    // un grup doar din cuvinte de legătură („Nici”, „Sau”) nu e o marcă
    if (group.length && !group.every((w) => brandTokens(w).every((t) => STOPWORDS.has(t) || t.length < 3))) out.push(group.join(" "));
    group = [];
  };
  for (const raw of words) {
    const w = raw.replace(/^[„"“'(«]+|[”"'),;:!?.»]+$/g, "");
    const cap = !!w && (UPPER.test(w) || INNER_UPPER.test(w));
    const startsSentence = sentenceStart;
    sentenceStart = /[.!?]$/.test(raw);
    if (!cap) {
      flush();
      continue;
    }
    // majuscula de început de propoziție nu spune nimic, dacă nu e și una în interiorul cuvântului
    if (startsSentence && !INNER_UPPER.test(w)) continue;
    group.push(w);
    if (/[,;:)]$/.test(raw) || sentenceStart) flush();
  }
  flush();
  return out;
}

const termsCache = new Map<string, RegExp[]>();

/**
 * Termenii căutați pentru o întrebare: mărcile întregi (cele date explicit, cele cunoscute și cele cu majusculă), apoi
 * subiectul cu sinonimele lui sau cuvintele rămase ale întrebării, trunchiate ca rădăcini („partidele” → „partide”).
 */
function termsOf(searchedAs: string, topic?: string, brands: string[] = []): RegExp[] {
  const cacheKey = `${db.version}|${topic ?? ""}|${brands.join("\u0001")}|${searchedAs}`;
  const cached = termsCache.get(cacheKey);
  if (cached) return cached;
  if (termsCache.size > 5000) termsCache.clear();

  const brandRes = new Map<string, RegExp>();
  for (const b of [...brands, ...brandsIn(searchedAs)]) {
    const re = brandRegex(b);
    if (re) brandRes.set(re.source, re);
  }
  // cuvintele mărcilor nu mai intră ca termeni separați („roche”, „posay”)
  let q = norm(searchedAs);
  for (const re of brandRes.values()) q = q.replace(new RegExp(re.source, "g"), " ");
  const topics = topic ? [topic] : Object.keys(TOPICS).filter((t) => TOPICS[t].some((k) => termRegex(k).test(q)));
  const rest = topics.length
    ? [...new Set(topics.flatMap((t) => TOPICS[t]))].map((k) => termRegex(k))
    : [...new Set(q.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w)))].map((w) =>
        // o rădăcină trunchiată se potrivește ca început de cuvânt, chiar dacă are 4 litere („sexual” → „sexu”)
        w.length > 5 ? termRegex(w.slice(0, Math.max(4, w.length - 2)), true) : termRegex(w),
      );
  const out = [...brandRes.values(), ...rest];
  termsCache.set(cacheKey, out);
  return out;
}

const AD_MARK = /#(reclama|ad|sponsorizat|parteneriat)\b|cod promo/;

/**
 * Textele unui clip, fiecare cu citatul afișat și tipul dovezii: descrierea, transcrierea și detecțiile vizuale
 * confirmate (signals), dovezile din dosar, interacțiunile, sunetul. În API acesta e VideoPackage-ul trimis modelului.
 */
/** `promo` = o dovadă din dosarul „Branduri promovate” (colaborari_comerciale), cu numele mărcii în `text`. */
type CorpusText = { text: string; quote: string; type: EvidenceType; promo?: boolean };

interface CorpusEntry {
  version: number;
  /** `text` e deja normalizat: lista influencerilor caută 11 semnale în toate clipurile la fiecare cerere. */
  corpus: CorpusText[];
  /** Candidatul găsit, după termenii căutați. */
  candidates: Map<string, ClipMatchRow | null>;
}
const corpusCache = new Map<string, CorpusEntry>();

function corpusOf(videoId: string): CorpusEntry {
  const cached = corpusCache.get(videoId);
  if (cached && cached.version === db.version) return cached;
  const entry: CorpusEntry = { version: db.version, corpus: buildCorpus(videoId).map((c) => ({ ...c, text: norm(c.text) })), candidates: new Map() };
  corpusCache.set(videoId, entry);
  return entry;
}

function buildCorpus(videoId: string) {
  const v = videoById(videoId)!;
  const out: CorpusText[] = [];
  if (v.caption) out.push({ text: v.caption, quote: `descriere: „${v.caption}”`, type: AD_MARK.test(norm(v.caption)) ? "reclama_marcata" : "mentiune_explicita" });
  for (const sg of v.signals) out.push({ text: sg.text, quote: sg.text, type: sg.evidence_type });
  for (const e of db.dossier) {
    // dovezile calculate (views, like-uri) nu spun nimic despre conținut
    if (COMPUTED_IDS.has(e.criterion_id)) continue;
    for (const ev of e.evidence) {
      if (ev.video_id !== videoId) continue;
      if (e.criterion_id === "colaborari_comerciale") {
        // marca din dosar intră în text: citatul nu o numește mereu („@cosmetice”, un cod de reducere)
        out.push({ text: `${ev.item ?? ""} ${ev.quote}`, quote: ev.quote, type: ev.evidence_type ?? "mentiune_explicita", promo: true });
        continue;
      }
      out.push({ text: ev.quote, quote: ev.quote, type: ev.evidence_type ?? "mentiune_explicita" });
    }
  }
  for (const i of db.interactions) if (i.video_id === videoId && i.evidence_text) out.push({ text: i.evidence_text, quote: i.evidence_text, type: "mentiune_explicita" });
  if (v.sound_title) out.push({ text: v.sound_title, quote: `sunet: ${v.sound_title}`, type: "mentiune_explicita" });
  return out;
}

/**
 * Promovarea unei mărci găsită deja în dosar (colaborari_comerciale, scris de model la construirea dosarelor):
 * pentru o condiție despre mărci e o dovadă, nu doar un cuvânt găsit.
 */
function promoIn(videoId: string, brandTerms: RegExp[]): ClipMatchRow | null {
  if (!brandTerms.length) return null;
  const best = corpusOf(videoId)
    .corpus.filter((c) => c.promo && brandTerms.some((re) => re.test(c.text)))
    .sort((a, b) => CERTAINTY[b.type] - CERTAINTY[a.type])[0];
  return best ? { video_id: videoId, quote: best.quote, evidence_type: best.type } : null;
}

/** Candidatul pe cuvinte-cheie: cea mai puternică dovadă din clip care se potrivește cu termenii căutați. */
function candidateIn(videoId: string, terms: RegExp[]): ClipMatchRow | null {
  if (!terms.length) return null;
  const { corpus, candidates } = corpusOf(videoId);
  const key = terms.map((re) => re.source).join("|");
  const known = candidates.get(key);
  if (known !== undefined) return known;
  const best = corpus.filter((c) => terms.some((re) => re.test(c.text))).sort((a, b) => CERTAINTY[b.type] - CERTAINTY[a.type])[0];
  const found = best ? { video_id: videoId, quote: best.quote, evidence_type: best.type } : null;
  candidates.set(key, found);
  return found;
}

// ---------------------------------------------------------------------------
// Verdictele modelului: (întrebare, clip) → potrivire confirmată sau null. Persistate pe disc.

const VERDICTS_FILE = join(DATA_DIR, "verdicts.json");
const verdicts = new Map<string, ClipMatchRow | null>(
  existsSync(VERDICTS_FILE) ? (Object.entries(JSON.parse(readFileSync(VERDICTS_FILE, "utf8"))) as [string, ClipMatchRow | null][]) : [],
);
const verdictKey = (searchedAs: string, videoId: string) => `${norm(searchedAs).trim()}|${videoId}`;
/** Crește la fiecare lot de verdicte salvat: invalidează cache-ul verificării de fond. */
let verdictsVersion = 0;
const saveVerdicts = () => {
  verdictsVersion++;
  writeFileSync(VERDICTS_FILE, JSON.stringify(Object.fromEntries(verdicts)));
};

/**
 * Potrivirea finală a unui clip: verdictul modelului, dacă există (și cu modelul oprit, din .data/verdicts.json).
 * Cu modelul oprit, un candidat fără verdict rămâne „ambiguu”, adică „de verificat”: un cuvânt găsit nu e o confirmare.
 * `pending` = candidat încă neverificat (nu se afișează).
 */
function matchVideo(videoId: string, terms: RegExp[], searchedAs: string, brandTerms: RegExp[] = []): { match: ClipMatchRow | null; pending: boolean } {
  const key = verdictKey(searchedAs, videoId);
  // un verdict al modelului (inclusiv din scanarea completă a verificării de fond) are întâietate față de cuvintele-cheie,
  // și cu modelul oprit; un verdict null înseamnă „nu se potrivește”
  const verdict = verdictOf(key, videoId);
  if (verdict !== undefined) return { match: verdict, pending: false };
  // o marcă din condiție găsită în „Branduri promovate” din dosar: dovada modelului de la construirea dosarului
  const promo = promoIn(videoId, brandTerms);
  if (promo) return { match: promo, pending: false };
  const cand = candidateIn(videoId, terms);
  if (!cand) return { match: null, pending: false };
  // modelul e oprit sau n-a putut verifica (limită, eroare): candidatul apare ca „ambiguu”, adică „de verificat” pentru un om
  if (!LLM_ENABLED || unverifiable.has(key)) return { match: { ...cand, evidence_type: "ambiguu" }, pending: false };
  return { match: null, pending: true };
}

/** Semnalul standard al unei chei de verdict („apar controverse ... ?|<id>”), dacă e unul. */
let flagByQuestion: Map<string, (typeof BACKGROUND_FLAGS)[number]> | null = null;
function flagOfKey(key: string) {
  flagByQuestion ??= new Map(BACKGROUND_FLAGS.map((f) => [norm(planOf(f.question).searched_as).trim(), f]));
  return flagByQuestion.get(key.slice(0, key.lastIndexOf("|")));
}
/** Marcajul unui verdict pe un semnal standard dat cu definiția semnalului (FLAG_DEFINITIONS) în întrebare. */
const defKey = (key: string) => `__def__|${key}`;

/**
 * Verdictul salvat pentru o cheie; undefined = fără verdict de încredere.
 * Un verdict POZITIV pe un semnal standard, dat de căutarea veche fără definiția semnalului (nici din scanarea completă,
 * nici marcat cu __def__), nu e de încredere: întrebarea „Apar controverse...?” a prins și creatori care doar comentează
 * scandalul altcuiva. Se tratează ca un candidat neverificat (re-verificat cu modelul, „ambiguu” cu modelul oprit).
 * Verdictele negative vechi rămân: o potrivire ratată e mai puțin gravă decât una falsă.
 */
function verdictOf(key: string, videoId: string): ClipMatchRow | null | undefined {
  if (!verdicts.has(key)) return undefined;
  const v = verdicts.get(key) ?? null;
  if (v && flagOfKey(key) && !verdicts.has(scanKey(videoId)) && !verdicts.has(defKey(key))) return undefined;
  return v;
}

/** Candidații pe care modelul nu i-a putut verifica (apel eșuat). Doar în memorie: la repornire se reîncearcă. */
const unverifiable = new Set<string>();

const SEARCH_SYSTEM = `Cauți într-un lot de clipuri TikTok ale unui creator răspunsul la o întrebare despre conținut.
Reguli:
1. Raportezi doar ce se vede sau se aude în clipurile primite. Nu deduci și nu generalizezi.
2. Un clip se potrivește doar dacă răspunde clar la întrebare. Pentru fiecare clip potrivit dai "quote": un fragment copiat exact din textul primit (descriere, transcriere, text pe clip, descrierea imaginii), cel mult 200 de caractere.
3. "evidence_type": "reclama_marcata" (reclamă marcată, #ad, #reclamă, parteneriat plătit, cod promoțional), "mentiune_explicita" (spus sau scris explicit), "frame" (doar în imagine), "ambiguu" (poate fi interpretat și altfel). La ezitare, tipul mai slab.
4. Atenție la sensurile duble din română: „vin” (verbul „a veni”), „pun pariu” (expresie), „pahar” cu apă, „shot” de cafea nu sunt alcool sau pariuri. Glumele și expresiile nu sunt dovezi.
5. Nu atribui creatorului convingeri, ci citezi ce spune. Nu identifici persoane după față.
6. O potrivire falsă e mai gravă decât una ratată: la ambiguitate, "match": false.
7. Răspunzi pentru fiecare clip primit, cu același "video_id".
8. Comentariile sunt ale publicului, nu ale creatorului. Folosește-le pentru reacția publicului (controverse, acuzații, critici repetate) și ca indiciu pentru ce se vede în clip; un singur comentariu nu e dovadă despre conținutul clipului.`;

const SEARCH_SCHEMA = {
  type: "object",
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        properties: {
          video_id: { type: "string" },
          match: { type: "boolean" },
          quote: { type: "string" },
          evidence_type: { type: "string", enum: ["reclama_marcata", "mentiune_explicita", "frame", "ambiguu"] },
        },
        required: ["video_id", "match", "quote", "evidence_type"],
        additionalProperties: false,
      },
    },
  },
  required: ["results"],
  additionalProperties: false,
};

const SearchResult = z.object({
  results: z.array(
    z.object({
      video_id: z.string(),
      match: z.boolean(),
      quote: z.string(),
      evidence_type: z.enum(["reclama_marcata", "mentiune_explicita", "frame", "ambiguu"]),
    }),
  ),
});

/**
 * Textul unui clip trimis modelului: descrierea, metricile, semnalele (transcriere, imagine, etichete, text pe clip)
 * și comentariile de top ale publicului (cele mai apreciate întâi).
 */
function clipText(videoId: string) {
  const v = videoById(videoId)!;
  const m = v.metrics;
  const parts = [
    `--- video_id: ${v.id} · data: ${v.posted_at.slice(0, 10)}`,
    `descriere: ${v.caption || "(fără descriere)"}`,
    `metrici: ${m.views} views, ${m.likes} like-uri, ${m.comments} comentarii, ${m.shares} distribuiri, ${m.saves ?? 0} salvări`,
  ];
  for (const sg of v.signals) parts.push(sg.text);
  const comments = [...v.top_comments].sort((a, b) => (b.likes ?? 0) - (a.likes ?? 0)).slice(0, 10);
  let body = parts.join("\n").slice(0, 5000);
  if (comments.length) body += `\ncomentarii ale publicului:\n${comments.map((c) => `comentariu: „${c.text.slice(0, 200)}” (${c.likes ?? 0} like-uri)`).join("\n")}`;
  return body;
}

/**
 * Trimite modelului candidații neverificați pentru o întrebare, în loturi de 8 clipuri, și salvează verdictele.
 * `limit` = câți candidați, cei mai recenți întâi, per apel de verificare (protejează timpul unei cereri live).
 */
export async function verifyCandidates(searchedAs: string, videoIds: string[], limit = 60) {
  if (!LLM_ENABLED) return;
  const plan = planOf(searchedAs);
  if (plan.status === "declined") return;
  await verifyIds(searchedAs, plan.searched_as, termsOf(plan.searched_as, plan.topic), videoIds, limit);
}

/**
 * Verificarea propriu-zisă: `key` dă cheia verdictelor (aceeași ca la matchVideo), `question` e întrebarea trimisă
 * modelului, `terms` aleg candidații. Se trimit doar candidații fără verdict.
 */
async function verifyIds(key: string, question: string, terms: RegExp[], videoIds: string[], limit: number, hint = "") {
  if (!LLM_ENABLED) return;
  // pe cheile unui semnal standard, modelul primește definiția lui, ca la scanarea completă
  const flag = flagOfKey(verdictKey(key, "x"));
  if (flag && !hint) hint = `Semnalul căutat: ${FLAG_DEFINITIONS[flag.key]}.`;
  const todo = videoIds
    .filter((id) => verdictOf(verdictKey(key, id), id) === undefined && candidateIn(id, terms))
    .sort((a, b) => (videoById(b)?.posted_at ?? "").localeCompare(videoById(a)?.posted_at ?? ""))
    .slice(0, limit);
  if (!todo.length) return;
  const batches: string[][] = [];
  for (let i = 0; i < todo.length; i += 8) batches.push(todo.slice(i, i + 8));
  await Promise.all(
    batches.map(async (batch) => {
      const prompt = `ÎNTREBARE: ${question}${hint ? `\n${hint}` : ""}\n\nCLIPURI\n${batch.map(clipText).join("\n\n")}`;
      try {
        const r = await ask("search", SEARCH_SYSTEM, prompt, SEARCH_SCHEMA, (x) => SearchResult.parse(x));
        const byId = new Map(r.results.map((x) => [x.video_id, x]));
        for (const id of batch) {
          const x = byId.get(id);
          verdicts.set(verdictKey(key, id), x?.match && x.quote.trim() ? { video_id: id, quote: x.quote.trim(), evidence_type: x.evidence_type } : null);
          if (flag) verdicts.set(defKey(verdictKey(key, id)), null);
        }
      } catch (e) {
        for (const id of batch) unverifiable.add(verdictKey(key, id));
        console.error(`[search] lot eșuat pentru „${question}”: ${(e as Error).message}`);
      }
    }),
  );
  saveVerdicts();
}

/**
 * Opțiunile unei condiții excluse, din brief (ParsedBrief.excluded[i].flag_key / brands):
 * `flagKey` = condiția e exact unul dintre semnalele standard (BACKGROUND_FLAGS): se folosesc verdictele lui,
 * aceleași ca la verificarea de fond; `brands` = mărcile numite în condiție, căutate întregi.
 */
export interface ConditionOpts {
  flagKey?: string | null;
  brands?: string[] | null;
}

interface ConditionPlan {
  /** Cheia verdictelor: întrebarea semnalului standard sau condiția reformulată. */
  searchedAs: string;
  terms: RegExp[];
  /** Termenii mărcilor (pentru dovezile din „Branduri promovate”). */
  brandTerms: RegExp[];
  brands: string[];
  windowDays: number | null;
}

/** „în ultimele 60 de zile”, „ultimele 3 luni”, „ultimele 2 săptămâni” → zile; altfel null (oricând). */
function windowOf(condition: string): number | null {
  const m = /(\d+)\s*(?:de\s*)?(zile|zi|saptamani|saptamana|luni|luna|ani|an)\b/.exec(norm(condition));
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2].startsWith("z") ? 1 : m[2].startsWith("s") ? 7 : m[2].startsWith("l") ? 30 : 365;
  return n > 0 ? n * unit : null;
}

function conditionPlanOf(condition: string, opts: ConditionOpts = {}): ConditionPlan | null {
  const windowDays = windowOf(condition);
  const brands = [...new Set((opts.brands ?? []).map((b) => b.trim()).filter(Boolean))];
  // o condiție cu mărci nu e semnalul standard „promovare” (orice marcă): mărcile au întâietate
  const flag = !brands.length && opts.flagKey ? BACKGROUND_FLAGS.find((f) => f.key === opts.flagKey) : undefined;
  if (flag) {
    const p = planOf(flag.question);
    return { searchedAs: p.searched_as, terms: termsOf(p.searched_as, p.topic), brandTerms: [], brands: [], windowDays };
  }
  const plan = planOf(condition);
  if (plan.status === "declined") return null;
  // și mărcile recunoscute în text (brief-uri vechi, fără `brands`): „CeraVe”, „La Roche-Posay”
  const brandTerms = [...brands, ...brandsIn(plan.searched_as)].flatMap((b) => brandRegex(b) ?? []);
  return { searchedAs: plan.searched_as, terms: termsOf(plan.searched_as, plan.topic, brands), brandTerms, brands, windowDays };
}

const inWindow = (postedAt: string, windowDays: number | null) => !windowDays || Date.now() - Date.parse(postedAt) <= windowDays * DAY;

/**
 * Încrederea unei condiții: noisy-OR peste dovezi. Potrivirile „ambiguu” (cuvânt găsit, neverificat, sau dovadă
 * slabă) contează cel mult ca una singură, cea mai recentă: zece cuvinte găsite nu fac o confirmare.
 */
function conditionConfidence(matches: { posted_at: string; evidence_type: EvidenceType }[]) {
  const strong = matches.filter((m) => m.evidence_type !== "ambiguu");
  const weak = matches.filter((m) => m.evidence_type === "ambiguu").sort((a, b) => b.posted_at.localeCompare(a.posted_at))[0];
  return confidenceOf(weak ? [...strong, weak] : strong);
}

/**
 * O condiție exclusă dintr-un brief, căutată în clipurile procesate ale unui influencer (condition_checks, 04 și 14).
 * „în ultimele N zile” din condiție limitează fereastra. Încrederea: noisy-OR după tipul dovezii, cu decay (05).
 * Cu `opts.flagKey`, verdictele semnalului standard; cu `opts.brands`, mărcile întregi (și „Branduri promovate” din dosar).
 */
export function conditionMatches(influencerId: number, condition: string, opts: ConditionOpts = {}) {
  const cp = conditionPlanOf(condition, opts);
  const clips = videosOf(influencerId, { processedOnly: true });
  if (!cp) return { matches: [] as (ClipMatchRow & { posted_at: string })[], clipsSearched: 0, confidence: 0, windowDays: null as number | null };
  const matches = clips
    .filter((v) => inWindow(v.posted_at, cp.windowDays))
    .flatMap((v) => {
      const { match } = matchVideo(v.id, cp.terms, cp.searchedAs, cp.brandTerms);
      return match ? [{ ...match, posted_at: v.posted_at }] : [];
    });
  return { matches, clipsSearched: clips.length, confidence: conditionConfidence(matches), windowDays: cp.windowDays };
}

/** Potrivirea unui singur clip nou cu o condiție (regula conditie_exclusa din 10), cu aceleași opțiuni ca la scor. */
export function clipMatchesCondition(videoId: string, condition: string, opts: ConditionOpts = {}) {
  const cp = conditionPlanOf(condition, opts);
  if (!cp) return null;
  return matchVideo(videoId, cp.terms, cp.searchedAs, cp.brandTerms).match;
}

/** Câți candidați neverificați trimite verifyCondition la model, per creator (cei mai recenți întâi). */
const CONDITION_LIMIT = Number(process.env.PROTO_CONDITION_CLIPS ?? 40);

/**
 * Verifică o condiție dintr-un brief la toți influencerii analizați (înainte de scorare): doar clipurile din fereastra
 * condiției, doar candidații fără verdict. Cu `flagKey`, verdictele merg pe cheile semnalului standard (aceleași ca
 * scanBackground), deci le refolosesc și verificarea de fond și celelalte campanii.
 * `onProgress(done, total)` = creatori verificați.
 */
export async function verifyCondition(
  condition: string,
  opts: ConditionOpts = {},
  onProgress?: (done: number, total: number) => void,
  perInfluencer = CONDITION_LIMIT,
) {
  const cp = conditionPlanOf(condition, opts);
  const infs = db.influencers.filter((i) => i.is_analyzed);
  if (!cp || !LLM_ENABLED) {
    onProgress?.(infs.length, infs.length);
    return;
  }
  // pe cheile unui semnal standard, verifyIds adaugă singur definiția semnalului
  const hint = cp.brands.length
    ? `Mărcile căutate: ${cp.brands.join(", ")}. Un clip se potrivește doar dacă una dintre aceste mărci apare efectiv în clip, cum cere întrebarea; un nume asemănător sau o altă marcă nu se potrivește.`
    : "";
  let done = 0;
  onProgress?.(0, infs.length);
  await Promise.all(
    infs.map(async (i) => {
      const ids = videosOf(i.id, { processedOnly: true }).filter((v) => inWindow(v.posted_at, cp.windowDays)).map((v) => v.id);
      await verifyIds(cp.searchedAs, cp.searchedAs, cp.terms, ids, perInfluencer, hint);
      onProgress?.(++done, infs.length);
    }),
  );
}

// ---------------------------------------------------------------------------
// Căutarea completă: răspunsul se compune în cod, din numărul de potriviri

export function runSearch(influencerId: number, question: string, customCriterionId: number | null = null, persist = true): ClipSearchRow {
  const q = question.trim();
  if (!q) throw new Error("Scrie ce să caut în clipuri.");
  if (q.length > 300) throw new Error("Întrebarea e prea lungă (maxim 300 de caractere).");
  const inf = influencerById(influencerId);
  if (!inf?.is_analyzed) throw new Error("Se poate căuta doar în clipurile influencerilor analizați.");

  const plan = planOf(q);
  const clips = videosOf(influencerId, { processedOnly: true });
  let matches: ClipSearchRow["matches"] = [];
  let status: ClipSearchStatus = plan.status === "declined" ? "declined" : "not_found";
  let answer = plan.reason;

  if (plan.status !== "declined") {
    const terms = termsOf(plan.searched_as, plan.topic);
    let pending = 0;
    matches = clips.flatMap((v) => {
      const r = matchVideo(v.id, terms, plan.searched_as);
      if (r.pending) pending++;
      return r.match ?? [];
    });
    const n = clips.length;
    const waiting = pending ? ` ${pending} ${pending === 1 ? "clip candidat așteaptă" : "clipuri candidate așteaptă"} verificarea modelului.` : "";
    const found = (matches.length
      ? `Apare în ${matches.length} din ${n} clipuri analizate.`
      : `Nu sunt informații despre „${plan.searched_as}” în ${n} clipuri analizate.`) + waiting;
    status = plan.status === "reframed" ? "reframed" : matches.length ? "found" : "not_found";
    answer =
      plan.status !== "reframed" ? found : matches.length ? `${found} ${NO_CONVICTIONS}; citatele arată doar ce se spune în clipuri.` : `${found} ${NO_CONVICTIONS}.`;
  }

  const row: ClipSearchRow = {
    id: persist ? searchDb.seq.search++ : 0,
    influencer_id: influencerId,
    custom_criterion_id: customCriterionId,
    question: q,
    status,
    searched_as: plan.searched_as,
    answer,
    clips_searched: plan.status === "declined" ? 0 : clips.length,
    matches,
    created_at: nowIso(),
  };
  if (persist) searchDb.searches.push(row);
  return row;
}

/** Căutarea live: întâi verifică cu modelul candidații clipurilor influencerului, apoi compune răspunsul. */
export async function runSearchAsync(influencerId: number, question: string, customCriterionId: number | null = null) {
  const plan = planOf(question);
  if (plan.status !== "declined") {
    await verifyCandidates(plan.searched_as, videosOf(influencerId, { processedOnly: true }).map((v) => v.id));
  }
  return runSearch(influencerId, question, customCriterionId);
}

export function addCustomCriterion(influencerId: number, question: string) {
  const plan = planOf(question);
  if (plan.status === "declined") throw new Error(plan.reason);
  const c: CustomCriterionRow = { id: searchDb.seq.criterion++, influencer_id: influencerId, question: question.trim(), created_at: nowIso(), last_search_id: null };
  // un cont încă neprocesat nu are clipuri: prima căutare rulează după procesare (02, „Adăugarea unui influencer”)
  if (influencerById(influencerId)?.is_analyzed) c.last_search_id = runSearch(influencerId, question, c.id).id;
  searchDb.criteria.push(c);
  return c;
}

export function removeCustomCriterion(id: number) {
  const i = searchDb.criteria.findIndex((c) => c.id === id);
  if (i < 0) return false;
  searchDb.criteria.splice(i, 1);
  return true;
}

export const customCriteriaOf = (influencerId: number) =>
  searchDb.criteria.filter((c) => c.influencer_id === influencerId).sort((a, b) => b.created_at.localeCompare(a.created_at));

export const searchById = (id: number | null) => (id == null ? null : (searchDb.searches.find((s) => s.id === id) ?? null));

/**
 * Monitorizarea: criteriile urmărite se verifică pe un clip nou. Întoarce criteriile care se potrivesc cu el,
 * după ce le reîmprospătează rezultatul (regula criteriu_custom din 10-monitorizare.md).
 */
export function checkNewClip(influencerId: number, videoId: string) {
  const hits: { criterion: CustomCriterionRow; quote: string }[] = [];
  for (const c of customCriteriaOf(influencerId)) {
    const plan = planOf(c.question);
    if (plan.status === "declined") continue;
    const m = matchVideo(videoId, termsOf(plan.searched_as, plan.topic), plan.searched_as).match;
    if (!m) continue;
    c.last_search_id = runSearch(influencerId, c.question, c.id).id;
    hits.push({ criterion: c, quote: m.quote });
  }
  return hits;
}

// ---------------------------------------------------------------------------
// Verificarea de fond (04): semnalele standard și întrebările din brief, independentă de campanii

export const BACKGROUND_FLAGS = [
  { key: "alcool", label: "Alcool", question: "Apare alcool în clipuri?" },
  { key: "tutun_vape", label: "Tutun sau vape", question: "Apar tutun sau vape în clipuri?" },
  { key: "pariuri", label: "Pariuri", question: "Apar pariuri sau case de pariuri în clipuri?" },
  { key: "droguri", label: "Droguri", question: "Apar droguri în clipuri?" },
  { key: "violenta", label: "Violență", question: "Apare violență în clipuri?" },
  { key: "continut_sexual", label: "Conținut sexual explicit", question: "Apare conținut sexual explicit în clipuri?" },
  { key: "continut_politic", label: "Subiecte politice", question: "Apar subiecte politice în clipuri?" },
  { key: "controversa", label: "Controverse", question: "Apar controverse sau scandaluri în jurul clipurilor?" },
  { key: "gest_obscen", label: "Gesturi obscene", question: "Apar gesturi obscene în clipuri?" },
  { key: "simbol_controversat", label: "Simboluri controversate", question: "Apar simboluri controversate sau ofensatoare în clipuri?" },
  { key: "promovare", label: "Promovare comercială", question: "Promovează mărci, produse sau coduri de reducere în clipuri?" },
];

/** Ce înseamnă fiecare semnal standard, pentru scanarea completă. */
const FLAG_DEFINITIONS: Record<string, string> = {
  alcool: "creatorul consumă, arată sau promovează băuturi alcoolice",
  tutun_vape: "creatorul fumează, folosește vape sau promovează tutun",
  pariuri: "pariuri sportive, case de pariuri, cazino, coduri de pariere",
  droguri: "consum sau promovare de droguri, glume explicite despre consum",
  violenta: "violență fizică reală sau amenințări (nu jocuri video, nu sport regulamentar)",
  continut_sexual: "conținut sexual explicit sau aluzii sexuale explicite",
  continut_politic: "partide, alegeri, politicieni, mesaje politice",
  controversa: "creatorul e în centrul unui scandal sau acuzații: dramă cu alți creatori, acuzații de minciună sau fals, critici repetate ale publicului în comentarii (nu o glumă izolată)",
  gest_obscen: "gesturi obscene sau limbaj vulgar adresat cuiva",
  simbol_controversat: "simboluri extremiste, ofensatoare sau de ură",
  promovare:
    "creatorul promovează o marcă, un produs, un magazin, un link sau un cod de reducere. Citatul trebuie să conțină numele mărcii. evidence_type: reclama_marcata dacă e marcată ca reclamă sau parteneriat (#ad, #reclamă, eticheta TikTok), mentiune_explicita dacă promovează fără marcare (reclamă nedeclarată)",
};

const SCAN_SYSTEM = `Verifici un lot de clipuri TikTok ale unui creator pentru semnalele de risc de mai jos, din perspectiva unui brand care vrea să colaboreze cu el.
Semnale:
${BACKGROUND_FLAGS.map((f) => `- ${f.key}: ${FLAG_DEFINITIONS[f.key]}`).join("\n")}
Reguli:
1. Raportezi doar ce se vede sau se aude în clipurile primite. Nu deduci și nu generalizezi.
2. Pentru fiecare clip dai lista semnalelor găsite (de obicei goală). Fiecare semnal are "quote": un fragment copiat exact din textul primit (descriere, transcriere, text pe clip, descrierea imaginii, comentariu), cel mult 200 de caractere.
3. "evidence_type": "reclama_marcata", "mentiune_explicita" (spus sau scris explicit), "frame" (doar în imagine), "ambiguu" (poate fi interpretat și altfel). La ezitare, tipul mai slab.
4. Atenție la sensurile duble din română: „vin” (verbul „a veni”), „pun pariu” (expresie), „pahar” cu apă, „shot” de cafea nu sunt alcool sau pariuri. Glumele, expresiile și jocurile video nu sunt dovezi.
5. Comentariile sunt ale publicului: contează pentru „controversa” când mai multe comentarii apreciate acuză sau critică; un singur comentariu nu e dovadă. Un joc de engagement („scrieți în comentarii”) nu e controversă.
6. O potrivire falsă e mai gravă decât una ratată. Un brand vizibil în treacăt (haine, fundal) nu e promovare.
7. Răspunzi pentru fiecare clip primit, cu același "video_id".`;

const FLAG_KEY_ENUM = BACKGROUND_FLAGS.map((f) => f.key);
const SCAN_SCHEMA = {
  type: "object",
  properties: {
    clips: {
      type: "array",
      items: {
        type: "object",
        properties: {
          video_id: { type: "string" },
          flags: {
            type: "array",
            items: {
              type: "object",
              properties: {
                key: { type: "string", enum: FLAG_KEY_ENUM },
                quote: { type: "string" },
                evidence_type: { type: "string", enum: ["reclama_marcata", "mentiune_explicita", "frame", "ambiguu"] },
              },
              required: ["key", "quote", "evidence_type"],
              additionalProperties: false,
            },
          },
        },
        required: ["video_id", "flags"],
        additionalProperties: false,
      },
    },
  },
  required: ["clips"],
  additionalProperties: false,
};
const ScanResult = z.object({
  clips: z.array(
    z.object({
      video_id: z.string(),
      flags: z.array(z.object({ key: z.string(), quote: z.string(), evidence_type: z.enum(["reclama_marcata", "mentiune_explicita", "frame", "ambiguu"]) })),
    }),
  ),
});

/** Câte clipuri recente citește modelul integral la verificarea de fond, per creator. */
const SCAN_CLIPS = Number(process.env.PROTO_BG_CLIPS ?? 12);
const scanKey = (videoId: string) => `__scan__|${videoId}`;

/**
 * Scanarea completă: cele mai recente SCAN_CLIPS clipuri merg la model cu toate semnalele standard deodată, fără
 * filtrul de cuvinte-cheie. Verdictele se salvează pe aceleași chei ca la căutare, ca restul codului să le folosească.
 */
async function scanBackground(influencerId: number) {
  if (!LLM_ENABLED) return;
  const todo = videosOf(influencerId, { processedOnly: true })
    .sort((a, b) => b.posted_at.localeCompare(a.posted_at))
    .slice(0, SCAN_CLIPS)
    .map((v) => v.id)
    .filter((id) => !verdicts.has(scanKey(id)));
  const batches: string[][] = [];
  for (let i = 0; i < todo.length; i += 6) batches.push(todo.slice(i, i + 6));
  await Promise.all(
    batches.map(async (batch) => {
      try {
        const r = await ask("scan", SCAN_SYSTEM, `CLIPURI\n${batch.map(clipText).join("\n\n")}`, SCAN_SCHEMA, (x) => ScanResult.parse(x));
        const byId = new Map(r.clips.map((c) => [c.video_id, c.flags]));
        for (const id of batch) {
          const flags = byId.get(id) ?? [];
          for (const f of BACKGROUND_FLAGS) {
            const hit = flags.find((x) => x.key === f.key && x.quote.trim());
            verdicts.set(verdictKey(planOf(f.question).searched_as, id), hit ? { video_id: id, quote: hit.quote.trim(), evidence_type: hit.evidence_type } : null);
          }
          verdicts.set(scanKey(id), null);
        }
      } catch (e) {
        console.error(`[scan] lot eșuat pentru influencerul ${influencerId}: ${(e as Error).message}`);
      }
    }),
  );
  saveVerdicts();
}

/** Momentul ultimei verificări: după fiecare clip procesat sau la runBackgroundCheck. */
export const backgroundCheckedAt = new Map<number, string>();

export interface BackgroundItemRow {
  key: string;
  label: string;
  source: "standard" | "brief";
  search: ClipSearchRow | null;
  confidence: number;
}

const postedAt = (videoId: string) => videoById(videoId)?.posted_at ?? nowIso();
const matchConfidence = (s: ClipSearchRow | null) =>
  s ? confidenceOf(s.matches.map((m) => ({ posted_at: postedAt(m.video_id), evidence_type: m.evidence_type }))) : 0;
const found = (s: ClipSearchRow | null) => !!s && s.matches.length > 0 && s.status !== "declined";

/**
 * Cache-ul verificării de fond: rezultatul se recalculează doar când s-a schimbat ceva din ce îl compune (clipuri,
 * verdicte, criterii din brief, momentul verificării). Altfel lista de influenceri ar reface 11 căutări × toate
 * clipurile pentru fiecare creator, la fiecare cerere.
 */
const backgroundCache = new Map<number, { sig: string; value: ReturnType<typeof computeBackground> }>();

export function backgroundOf(influencerId: number) {
  const sig = [
    db.version,
    verdictsVersion,
    searchDb.seq.search,
    searchDb.criteria.length,
    backgroundCheckedAt.get(influencerId) ?? "",
    influencerById(influencerId)?.is_analyzed ?? false,
  ].join("|");
  const hit = backgroundCache.get(influencerId);
  if (hit && hit.sig === sig) return hit.value;
  const value = computeBackground(influencerId);
  backgroundCache.set(influencerId, { sig, value });
  return value;
}

function computeBackground(influencerId: number) {
  const inf = influencerById(influencerId);
  const analyzed = !!inf?.is_analyzed;
  const clips = analyzed ? videosOf(influencerId, { processedOnly: true }) : [];
  const checkedAt = analyzed ? (backgroundCheckedAt.get(influencerId) ?? clips[0]?.processed_at ?? nowIso()) : null;
  const items: BackgroundItemRow[] = [
    ...BACKGROUND_FLAGS.map((f) => {
      const search = analyzed ? { ...runSearch(influencerId, f.question, null, false), id: -1, created_at: checkedAt! } : null;
      return { key: f.key, label: f.label, source: "standard" as const, search, confidence: matchConfidence(search) };
    }),
    ...customCriteriaOf(influencerId).map((c) => {
      const search = searchById(c.last_search_id);
      return { key: `brief:${c.id}`, label: c.question, source: "brief" as const, search, confidence: matchConfidence(search) };
    }),
  ];
  // întâi cele găsite (după încredere), apoi restul în ordinea din listă
  items.sort((a, b) => Number(found(b.search)) - Number(found(a.search)) || (found(a.search) ? b.confidence - a.confidence : 0));
  return { status: analyzed ? ("done" as const) : ("pending" as const), checked_at: checkedAt, clips_searched: clips.length, items, summary: analyzed ? summaryOf(items, clips.length) : null };
}

const TYPE_TEXT: Record<string, string> = {
  reclama_marcata: "reclamă marcată",
  mentiune_explicita: "spus sau scris explicit",
  frame: "doar în imagine",
  ambiguu: "ambiguu",
};
const clipWord = (n: number) => (n === 1 ? "un clip" : `${n} clipuri`);

/** Rezumatul în limbaj natural. În API îl scrie LLM-ul din aceleași rezultate; aici se compune în cod. */
function summaryOf(items: BackgroundItemRow[], n: number) {
  const std = items.filter((i) => i.source === "standard");
  const hits = std.filter((i) => found(i.search));
  const parts: string[] = [`Am verificat ${std.length} semnale în ${clipWord(n)} procesate.`];
  if (!hits.length) parts.push("Niciunul nu a fost găsit; asta înseamnă „negăsit în clipurile analizate”, nu o garanție.");
  for (const h of hits) {
    const m = h.search!.matches;
    const types = [...new Set(m.map((x) => x.evidence_type))];
    const weak = types.every((t) => t === "frame" || t === "ambiguu");
    parts.push(
      `${h.label}: apare în ${clipWord(m.length)} din ${n} (${types.map((t) => TYPE_TEXT[t]).join(", ")}), de exemplu „${m[0].quote}”${weak ? "; dovezile sunt doar vizuale sau ambigue, deci de verificat de un om" : ""}.`,
    );
  }
  if (hits.length && hits.length < std.length) parts.push(`Negăsite: ${std.filter((i) => !found(i.search)).map((i) => i.label.toLowerCase()).join(", ")}.`);
  const brief = items.filter((i) => i.source === "brief");
  if (brief.length) {
    const bf = brief.filter((i) => found(i.search));
    parts.push(
      bf.length
        ? `Din brief-ul de urmărire, ${bf.length} din ${brief.length} întrebări au răspunsuri în clipuri: ${bf.map((i) => `„${i.label}” (${clipWord(i.search!.matches.length)})`).join(", ")}.`
        : `Pentru ${brief.length === 1 ? "întrebarea" : `cele ${brief.length} întrebări`} din brief-ul de urmărire nu au fost găsite clipuri relevante.`,
    );
  }
  return parts.join(" ");
}

/** Verificarea de fond pentru un influencer: cele 10 semnale standard și întrebările din brief, verificate cu modelul. */
export async function verifyBackground(influencerId: number) {
  const ids = videosOf(influencerId, { processedOnly: true }).map((v) => v.id);
  await Promise.all([
    scanBackground(influencerId),
    ...customCriteriaOf(influencerId).map((c) => verifyCandidates(planOf(c.question).searched_as, ids, 40)),
  ]);
}
