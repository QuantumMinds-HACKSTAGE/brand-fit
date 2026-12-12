// Căutarea în clipuri și criteriile custom (14-cautare-clipuri.md). În API, planul și potrivirile le face
// LLM-ul după prompts/cautare-clipuri.md; aici, reguli și cuvinte-cheie pe textul clipurilor din mock-uri.

import { CERTAINTY, type EvidenceType } from "./data";
import { COMPUTED_IDS, DAY, confidenceOf, db, influencerById, norm, nowIso, videosOf } from "./store";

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
    "sau sa se isi niste multe mult putin"
  ).split(" "),
);

function termRegex(term: string) {
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // termenii scurți se potrivesc doar ca un cuvânt întreg, ceilalți și ca început de cuvânt („partid” → „partidele”)
  return term.length <= 4 ? new RegExp(`\\b${esc}\\b`) : new RegExp(`\\b${esc}`);
}

function termsOf(searchedAs: string, topic?: string): RegExp[] {
  const q = norm(searchedAs);
  const topics = topic ? [topic] : Object.keys(TOPICS).filter((t) => TOPICS[t].some((k) => termRegex(k).test(q)));
  if (topics.length) return [...new Set(topics.flatMap((t) => TOPICS[t]))].map(termRegex);
  return [...new Set(q.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOPWORDS.has(w)))]
    .map((w) => (w.length > 5 ? w.slice(0, Math.max(4, w.length - 2)) : w))
    .map(termRegex);
}

const AD_MARK = /#(reclama|ad|sponsorizat|parteneriat)\b|cod promo/;

/**
 * Textele unui clip, fiecare cu citatul afișat și tipul dovezii: descrierea, transcrierea și detecțiile vizuale
 * confirmate (signals), dovezile din dosar, interacțiunile, sunetul. În API acesta e VideoPackage-ul trimis modelului.
 */
function corpusOf(videoId: string) {
  const v = db.videos.find((x) => x.id === videoId)!;
  const out: { text: string; quote: string; type: EvidenceType }[] = [];
  if (v.caption) out.push({ text: v.caption, quote: `descriere: „${v.caption}”`, type: AD_MARK.test(norm(v.caption)) ? "reclama_marcata" : "mentiune_explicita" });
  for (const sg of v.signals) out.push({ text: sg.text, quote: sg.text, type: sg.evidence_type });
  for (const e of db.dossier) {
    // dovezile calculate (views, like-uri) nu spun nimic despre conținut
    if (COMPUTED_IDS.has(e.criterion_id)) continue;
    for (const ev of e.evidence) {
      if (ev.video_id !== videoId) continue;
      out.push({ text: ev.quote, quote: ev.quote, type: ev.evidence_type ?? "mentiune_explicita" });
    }
  }
  for (const i of db.interactions) if (i.video_id === videoId && i.evidence_text) out.push({ text: i.evidence_text, quote: i.evidence_text, type: "mentiune_explicita" });
  if (v.sound_title) out.push({ text: v.sound_title, quote: `sunet: ${v.sound_title}`, type: "mentiune_explicita" });
  return out;
}

/** Cea mai puternică dovadă din clip care se potrivește cu termenii căutați. */
function matchVideo(videoId: string, terms: RegExp[]): ClipMatchRow | null {
  if (!terms.length) return null;
  const hits = corpusOf(videoId).filter((c) => terms.some((re) => re.test(norm(c.text))));
  if (!hits.length) return null;
  const best = hits.sort((a, b) => CERTAINTY[b.type] - CERTAINTY[a.type])[0];
  return { video_id: videoId, quote: best.quote, evidence_type: best.type };
}

/**
 * O condiție exclusă dintr-un brief, căutată în clipurile procesate ale unui influencer (condition_checks, 04 și 14).
 * „în ultimele N zile” din condiție limitează fereastra. Încrederea: noisy-OR după tipul dovezii, cu decay (05).
 */
export function conditionMatches(influencerId: number, condition: string) {
  const plan = planOf(condition);
  const clips = videosOf(influencerId, { processedOnly: true });
  if (plan.status === "declined") return { matches: [] as (ClipMatchRow & { posted_at: string })[], clipsSearched: 0, confidence: 0, windowDays: null };
  const windowDays = Number(/(\d+)\s*de\s*zile/.exec(norm(condition))?.[1] ?? NaN) || null;
  const terms = termsOf(plan.searched_as, plan.topic);
  const matches = clips
    .filter((v) => !windowDays || Date.now() - Date.parse(v.posted_at) <= windowDays * DAY)
    .flatMap((v) => {
      const m = matchVideo(v.id, terms);
      return m ? [{ ...m, posted_at: v.posted_at }] : [];
    });
  return { matches, clipsSearched: clips.length, confidence: confidenceOf(matches), windowDays };
}

/** Potrivirea unui singur clip nou cu o condiție (regula conditie_exclusa din 10). */
export function clipMatchesCondition(videoId: string, condition: string) {
  const plan = planOf(condition);
  if (plan.status === "declined") return null;
  return matchVideo(videoId, termsOf(plan.searched_as, plan.topic));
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
    matches = clips.flatMap((v) => matchVideo(v.id, terms) ?? []);
    const n = clips.length;
    const found = matches.length
      ? `Apare în ${matches.length} din ${n} clipuri analizate.`
      : `Nu sunt informații despre „${plan.searched_as}” în ${n} clipuri analizate.`;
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
    const m = matchVideo(videoId, termsOf(plan.searched_as, plan.topic));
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
];

/** Momentul ultimei verificări: după fiecare clip procesat sau la runBackgroundCheck. */
export const backgroundCheckedAt = new Map<number, string>();

export interface BackgroundItemRow {
  key: string;
  label: string;
  source: "standard" | "brief";
  search: ClipSearchRow | null;
  confidence: number;
}

const postedAt = (videoId: string) => db.videos.find((v) => v.id === videoId)?.posted_at ?? nowIso();
const matchConfidence = (s: ClipSearchRow | null) =>
  s ? confidenceOf(s.matches.map((m) => ({ posted_at: postedAt(m.video_id), evidence_type: m.evidence_type }))) : 0;
const found = (s: ClipSearchRow | null) => !!s && s.matches.length > 0 && s.status !== "declined";

export function backgroundOf(influencerId: number) {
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

// Un criteriu urmărit în starea inițială, ca demo-ul să arate alerta după o rulare de monitorizare:
// clipul nou al lui mock.ana (RESERVED în data.ts) conține un cod promoțional de pariuri.
addCustomCriterion(1, "Apar pariuri sau case de pariuri în clipuri?");
