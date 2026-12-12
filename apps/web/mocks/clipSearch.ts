// Căutarea în clipuri și criteriile custom (14-cautare-clipuri.md). În API, planul și potrivirile le face
// LLM-ul după prompts/cautare-clipuri.md; aici, reguli și cuvinte-cheie pe textul clipurilor din mock-uri.

import { db, influencerById, norm, nowIso, videosOf } from "./store";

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
  matches: { video_id: string; quote: string }[];
  created_at: string;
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

/** Textele unui clip, fiecare cu citatul care se afișează: descrierea, dovezile din dosar, interacțiunile, sunetul. */
function corpusOf(videoId: string) {
  const v = db.videos.find((x) => x.id === videoId)!;
  const out: { text: string; quote: string }[] = [];
  if (v.caption) out.push({ text: v.caption, quote: `descriere: „${v.caption}”` });
  for (const e of db.dossier) {
    for (const ev of e.evidence) {
      if (ev.video_id !== videoId) continue;
      // dovezile calculate (views, like-uri) nu spun nimic despre conținut
      if (["performanta", "crestere", "frecventa_postari", "autenticitate"].includes(e.criterion_id)) continue;
      out.push({ text: ev.quote, quote: ev.quote });
    }
  }
  for (const i of db.interactions) if (i.video_id === videoId && i.evidence_text) out.push({ text: i.evidence_text, quote: i.evidence_text });
  if (v.sound_title) out.push({ text: v.sound_title, quote: `sunet: ${v.sound_title}` });
  return out;
}

function matchVideo(videoId: string, terms: RegExp[]) {
  if (!terms.length) return null;
  const hit = corpusOf(videoId).find((c) => terms.some((re) => re.test(norm(c.text))));
  return hit ? { video_id: videoId, quote: hit.quote } : null;
}

// ---------------------------------------------------------------------------
// Căutarea completă: răspunsul se compune în cod, din numărul de potriviri

export function runSearch(influencerId: number, question: string, customCriterionId: number | null = null): ClipSearchRow {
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
    id: searchDb.seq.search++,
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
  searchDb.searches.push(row);
  return row;
}

export function addCustomCriterion(influencerId: number, question: string) {
  const plan = planOf(question);
  if (plan.status === "declined") throw new Error(plan.reason);
  const c: CustomCriterionRow = { id: searchDb.seq.criterion++, influencer_id: influencerId, question: question.trim(), created_at: nowIso(), last_search_id: null };
  const s = runSearch(influencerId, question, c.id);
  c.last_search_id = s.id;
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

// Un criteriu urmărit în starea inițială, ca demo-ul să arate alerta după o rulare de monitorizare:
// clipul nou al lui mock.ana (RESERVED în data.ts) conține un cod promoțional de pariuri.
addCustomCriterion(1, "Apar pariuri sau case de pariuri în clipuri?");
