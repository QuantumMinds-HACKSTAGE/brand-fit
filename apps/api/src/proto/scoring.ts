// Scorarea, după plan-graf-influenceri.md:
// fit = Σ p_c m_c / Σ p_c; risk = max(severitate × încredere); penalty = 1 − Π(1 − w_ij risk_j); score = fit (1 − risk)(1 − λ penalty)
// m_c vine, pe tipuri de criterii:
//   - criteriile llm: din fit.ts (Claude a citit fișa creatorului); fără fit calculat, o potrivire pe concepte (sinonime RO/EN)
//     între cerință și dosar, marcată „unverified” (estimare din cuvinte, de confirmat);
//   - criteriile calculate (performanta, crestere, frecventa_postari, autenticitate): din valoare și percentila ei în set;
//     autenticitatea e un criteriu de risc: potrivirea e 1 − scorul de anomalie;
//   - publicul țintă (fitOf(...).audience) și mărimea contului (follower_tiers) intră ca două componente în plus.
// Lipsa informațiilor nu e o potrivire medie: 0.3 și „unverified”.
// Riscul vine doar din condițiile excluse din brief, căutate în clipuri (04, 14); excepția e „autenticitate”.

import { followerTierOf, type FollowerTier, type RequiredCriterion } from "@brand-fit/shared";
import { conditionMatches } from "./clipSearch";
import { CERTAINTY, type CampaignRow, type EdgeRow, type ScoreRow } from "./data";
import { fitOf } from "./fit";
import {
  DAY,
  confidenceOf,
  criterionById,
  db,
  edgeOf,
  entryOf,
  influencerById,
  interactionsBetween,
  norm,
  round,
} from "./store";

const W_MIN = 0.2;
const RISK_MIN = 0.3;
const BETA = 0.25;
/** Potrivirea unui criteriu despre care dosarul nu spune nimic: sub o potrivire medie, ca lipsa să nu fie răsplătită. */
const MISSING = 0.3;
/**
 * Sub această potrivire pe nișă creatorul nu intră în clasament: nișa cerută nu apare nici ca temă secundară
 * (pe scala din fit.ts: 0.5–0.7 secundară, 0.3–0.4 tangențială, 0.3 fără informații, 0.2 nepotrivită).
 * O listă aleasă de un om (included_influencers) se păstrează întreagă.
 */
const NICHE_MIN = 0.45;
/** Ponderea publicului țintă (fitOf(...).audience) și a mărimii contului (follower_tiers) în fit. */
const AUDIENCE_W = 0.7;
const TIER_W = 0.5;
/** Clipuri fără temă adăugate la numitorul acoperirii nișei (fără model), ca un eșantion mic să nu pară specializare. */
const SHRINK_K = 10;
/** Componentele fit-ului care nu sunt criterii din dosar (le arată site-ul cu numele de aici). */
export const PSEUDO_CRITERIA: Record<string, string> = { public_tinta: "Public țintă", marime_cont: "Mărimea contului" };

type FitPart = ScoreRow["explanation"]["fit_breakdown"][number];
/** Cum s-a ajuns la potrivire: model (fit.ts), calcul din metrici, estimare din cuvinte sau lipsă de informații. */
type Basis = "model" | "calcul" | "cuvinte" | "lipsa";

// ---------------------------------------------------------------------------
// Fallback fără model: concepte cu sinonime RO/EN

const STOP = new Set(["fara", "sau", "pentru", "care", "este", "excesiv", "limbaj", "continut", "potrivit", "promoveaza", "ultimele", "zile", "creatori", "creator", "doar", "foarte", "mult", "multe"]);
const tokens = (s: string) => norm(s).split(/[^a-z0-9]+/).filter((t) => t.length >= 4 && !STOP.has(t));
const same = (a: string, b: string) => a.slice(0, 5) === b.slice(0, 5);

/**
 * Conceptele (teme, formate, piețe) și cuvintele prin care apar, fără diacritice. Un termen de cel puțin 4 litere
 * se potrivește ca prefix al unui cuvânt („haine” → „hainele”), unul mai scurt doar întreg, unul cu spații ca frază.
 * Temele din dosar (nisa_teme) vin dintr-o taxonomie fixă („modă”, „frumusețe și îngrijire”, „shopping și haul”...),
 * deci fiecare temă de acolo trebuie să cadă într-un concept de aici.
 */
const CONCEPTS: Record<string, string[]> = {
  moda: ["moda", "fashion", "haine", "haina", "outfit", "streetwear", "vestimentar", "imbracaminte", "tinuta", "garderob", "designer", "luxury", "lux", "sneaker", "incaltaminte", "pantofi", "accesorii", "look", "ootd", "stil vestimentar", "croitor", "alternative"],
  shopping: ["shopping", "haul", "cumparaturi", "unboxing", "reduceri", "magazin"],
  frumusete: ["frumusete", "beauty", "machiaj", "makeup", "skincare", "ingrijire", "cosmetic", "piele", "pielea", "ten", "parfum", "manichiura", "unghii", "coafur", "par"],
  lifestyle: ["lifestyle", "vlog", "viata de zi cu zi", "day in my life", "rutina zilnica", "cotidian"],
  gaming: ["gaming", "gamer", "jocuri", "joc", "esports", "games", "game", "minecraft", "fortnite", "fifa", "stream"],
  tech: ["tech", "tehnologie", "tehnologic", "gadget", "periferic", "tastatur", "mouse", "casti", "telefon", "laptop", "calculator", "pc", "hardware", "software", "ai"],
  mancare: ["mancare", "food", "gatit", "retet", "culinar", "restaurant", "bucatar", "cooking", "foodie", "desert"],
  umor: ["umor", "comedie", "amuzant", "haios", "funny", "glume", "gluma", "skit", "pamflet", "parodie", "satira", "meme", "energie"],
  fitness: ["fitness", "sport", "sala", "gym", "antrenament", "workout", "alergare", "lupta"],
  sanatate: ["sanatate", "nutritie", "wellness", "dieta", "health"],
  calatorii: ["calatori", "travel", "vacant", "turism", "excursi"],
  muzica: ["muzica", "music", "cantec", "piese", "artist", "manele", "rap", "trap", "concert"],
  auto: ["auto", "moto", "masini", "masina", "cars", "tuning", "motociclet"],
  familie: ["familie", "relatii", "cuplu", "parenting", "copii", "parinti", "mama", "tata"],
  animale: ["animale", "pets", "caini", "catei", "pisici", "animal"],
  bani: ["bani", "afaceri", "business", "antreprenor", "finante", "investiti", "economi"],
  educatie: ["educati", "educativ", "scoala", "studenti", "studentie", "facultate", "invatare", "tutorial", "istorie", "stiinta"],
  arta: ["arta", "creatie", "diy", "desen", "pictur", "handmade", "craft"],
  fotbal: ["fotbal", "football", "soccer"],
  casa: ["casa", "decor", "interior", "amenajar", "gradin"],
  divertisment: ["divertisment", "vedete", "celebritat", "showbiz", "entertainment", "film", "seriale", "cinema", "desene animate"],
  actualitate: ["actualitate", "social", "stiri", "politic", "societate"],
  romania: ["romania", "romana", "romanesc", "romaneasca", "romani", "ro"],
  engleza: ["engleza", "english", "international", "global"],
  review: ["review", "recenzi", "parere", "pareri", "testez", "test", "sincer", "onest", "echilibrat"],
  rutina: ["rutina", "pas cu pas", "tutorial", "get ready", "grwm", "demonstrati"],
};

/** Concepte vecine: o temă înrudită contează parțial („shopping și haul” e adesea despre haine). */
const RELATED: Record<string, Record<string, number>> = {
  moda: { shopping: 0.6, frumusete: 0.2, lifestyle: 0.2 },
  shopping: { moda: 0.6, frumusete: 0.3 },
  frumusete: { shopping: 0.3, sanatate: 0.3, moda: 0.2 },
  lifestyle: { calatorii: 0.4, moda: 0.3, frumusete: 0.3, casa: 0.3, mancare: 0.2, fitness: 0.2, familie: 0.2 },
  gaming: { tech: 0.5, umor: 0.1 },
  tech: { gaming: 0.5 },
  umor: { divertisment: 0.4 },
  divertisment: { umor: 0.4, muzica: 0.2 },
  mancare: { sanatate: 0.3 },
  sanatate: { fitness: 0.5, mancare: 0.3 },
  fitness: { sanatate: 0.5, fotbal: 0.4 },
  fotbal: { fitness: 0.4 },
};

const words = (t: string) => t.split(/[^a-z0-9]+/).filter(Boolean);

/** Conceptele care apar într-un text. */
function conceptsIn(text: string): Set<string> {
  const t = norm(text);
  const ws = words(t);
  const padded = ` ${ws.join(" ")} `;
  const out = new Set<string>();
  for (const [concept, terms] of Object.entries(CONCEPTS))
    if (terms.some((term) => (term.includes(" ") ? padded.includes(` ${term} `) : term.length >= 4 ? ws.some((w) => w.startsWith(term)) : ws.includes(term))))
      out.add(concept);
  return out;
}

/** Cât de bine acoperă conceptele găsite conceptul cerut: 1 la potrivire exactă, parțial la un concept vecin. */
function strength(wanted: string, found: Set<string>) {
  if (found.has(wanted)) return 1;
  let best = 0;
  for (const c of found) best = Math.max(best, RELATED[wanted]?.[c] ?? 0);
  return best;
}

/** Partea pozitivă a cerinței și cuvintele negate („fără limbaj vulgar” → „vulgar”). */
function splitDesired(desired: string) {
  const d = norm(desired);
  const negPart = d.includes("fara ") ? d.slice(d.indexOf("fara ") + 5).split(/[,.;]/)[0] : "";
  const neg = negPart.split(/[^a-z0-9]+/).filter((t) => t.length >= 5 && t !== "limbaj" && t !== "excesiv");
  const pos = negPart ? d.replace(negPart, "") : d;
  return { pos, neg };
}

const clipsLabel = (n: number) => (n === 1 ? "1 clip" : `${n} clipuri`);
const quoteDesired = (s: string) => `„${s.length > 60 ? `${s.slice(0, 57).trimEnd()}…` : s}”`;

/** Potrivirea fără model, din dosar: concepte cu sinonime și, la liste, numărul de clipuri al fiecărui element. */
function wordMatch(influencerId: number, req: RequiredCriterion): { match: number; reason: string; video_ids: string[] } | null {
  const e = entryOf(influencerId, req.criterion_id);
  if (!e || e.status === "fara_informatii") return null;
  const v = e.value as { items?: { name: string; count?: number }[]; text?: string } | null;
  const items = (v?.items ?? []).filter((i) => i.name);
  const text = [e.summary ?? "", v?.text ?? ""].join(" ");
  if (!items.length && !text.trim()) return null;

  const { pos, neg } = splitDesired(req.desired);
  const wanted = [...conceptsIn(pos)];
  const hayAll = [text, ...items.map((i) => i.name)].join(" ");
  const negHit = neg.some((t) => tokens(hayAll).some((h) => same(t, h)));
  const finish = (m: number, reason: string, ids: string[]) => {
    const match = round(Math.max(0.05, Math.min(0.95, m - (negHit ? 0.4 : 0))), 2);
    return { match, reason: negHit ? `${reason} Apare și ce cerința exclude („${neg.join(", ")}”).` : reason, video_ids: ids.slice(0, 3) };
  };
  const firstIds = e.evidence.map((x) => x.video_id);

  // listă de teme sau limbi (majoritatea elementelor cad în concepte): ponderea clipurilor care se potrivesc;
  // o listă de nume proprii (mărci: „e.l.f. Cosmetics” atinge din întâmplare „cosmetic”) merge pe ramura de text
  const itemConcepts = items.map((i) => ({ ...i, count: i.count ?? 1, concepts: conceptsIn(i.name) }));
  if (wanted.length && itemConcepts.filter((i) => i.concepts.size).length >= Math.max(1, itemConcepts.length / 2)) {
    const total = itemConcepts.reduce((s, i) => s + i.count, 0);
    const scored = itemConcepts.map((i) => ({ ...i, s: Math.max(...wanted.map((w) => strength(w, i.concepts))) }));
    const hits = scored.reduce((s, i) => s + i.count * i.s, 0);
    // SHRINK_K clipuri „fictive” fără temă: 1 clip din 1 pe temă nu e o acoperire de 100% și nu trece de 94 din 109
    const coverage = total ? hits / (total + SHRINK_K) : 0;
    const covered = wanted.filter((w) => scored.some((i) => i.concepts.has(w))).length / wanted.length;
    // ponderea temelor potrivite (plină de la 70%) și numărul de clipuri (plin de la 8), plus câte dintre conceptele cerute apar
    const f = 0.8 * (0.6 * Math.min(1, coverage / 0.7) + 0.4 * Math.min(1, hits / 8)) + 0.2 * covered;
    const good = scored.filter((i) => i.s > 0).sort((a, b) => b.s * b.count - a.s * a.count);
    const ids = e.evidence.filter((x) => x.item && good.some((g) => g.name === x.item)).map((x) => x.video_id);
    const reason = good.length
      ? `${good.slice(0, 3).map((g) => `${g.name} (${clipsLabel(g.count)})`).join(", ")} din ${clipsLabel(total)} cu ${items.length === 1 ? "o temă" : "teme"} se leagă de ${quoteDesired(req.desired)}; estimat din cuvinte, fără model.`
      : `Nimic din dosar (${items.slice(0, 3).map((i) => i.name).join(", ")}) nu se leagă de ${quoteDesired(req.desired)}; estimat din cuvinte, fără model.`;
    return finish(0.2 + 0.75 * f, reason, ids.length ? ids : firstIds);
  }

  // text (sau listă de nume proprii, ex. mărci): concepte comune și cuvinte comune
  const found = conceptsIn(hayAll);
  const fc = wanted.length ? wanted.reduce((s, w) => s + strength(w, found), 0) / wanted.length : 0;
  const posTok = tokens(pos);
  const hay = tokens(hayAll);
  const tokHits = posTok.filter((t) => hay.some((h) => same(t, h)));
  const ft = posTok.length ? Math.min(1, tokHits.length / Math.min(2, posTok.length)) : 0;
  const f = Math.max(fc, ft);
  const shared = [...new Set([...wanted.filter((w) => found.has(w)), ...tokHits])];
  const what = (v?.text ?? e.summary ?? items.map((i) => i.name).join(", ")).trim().replace(/\.$/, "");
  const reason = f > 0
    ? `Dosarul („${what.length > 90 ? `${what.slice(0, 87).trimEnd()}…` : what}”) are în comun cu cerința: ${shared.join(", ") || "teme înrudite"}; estimat din cuvinte, fără model.`
    : `Dosarul („${what.length > 90 ? `${what.slice(0, 87).trimEnd()}…` : what}”) nu spune nimic despre ${quoteDesired(req.desired)}; estimat din cuvinte, fără model.`;
  return finish(0.3 + 0.6 * f, reason, firstIds);
}

// ---------------------------------------------------------------------------
// Criteriile calculate

/** Percentila ca în store.ts (setComputed): partea din set strict sub valoare. */
function percentileOf(value: number, all: number[]) {
  return round(all.filter((x) => x < value).length / Math.max(1, all.length - 1), 2);
}

const pctText = (p: number) => `${Math.round(p * 100)}%`;
const fmtK = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n)));

/** Direcția cerută: implicit „mai mult e mai bine”; „scăzut/rar” o inversează, „moderat/constant” cere mijlocul setului. */
function directed(p: number, desired: string) {
  const d = norm(desired);
  if (/\b(moderat|echilibrat|mediu|medie|constant)/.test(d)) return { p: 1 - 2 * Math.abs(p - 0.5), note: " (cerința: la mijlocul setului)" };
  if (/\b(scazut|redus|rar|putin|mic|mica|lent)/.test(d) && !/\b(ridicat|mare|mult|crescut|inalt|bun)/.test(d)) return { p: 1 - p, note: " (cerința: valori mici)" };
  return { p, note: "" };
}

function computedMatch(influencerId: number, req: RequiredCriterion): { match: number; reason: string; video_ids: string[] } | null {
  const e = entryOf(influencerId, req.criterion_id);
  const v = e?.value as { value?: number; percentile?: number } | null;
  if (!e || e.status === "fara_informatii" || typeof v?.value !== "number" || typeof v.percentile !== "number") return null;
  const ids = e.evidence.slice(0, 3).map((x) => x.video_id);
  const m = db.metrics.get(influencerId);
  const val = v.value;

  if (req.criterion_id === "autenticitate") {
    // criteriu de risc: o anomalie mare = potrivire mică
    const match = round(Math.max(0.05, Math.min(0.95, 0.05 + 0.9 * (1 - val))), 2);
    const reason =
      val >= 0.4
        ? `Scor de anomalie ${val.toFixed(2)}: comentariile sunt mult sub mediana setului față de views; semnal de verificat, nu acuzație.`
        : `Fără anomalii notabile de engagement (scor de anomalie ${val.toFixed(2)}).`;
    return { match, reason, video_ids: ids };
  }

  let p = v.percentile;
  let reason: string;
  if (req.criterion_id === "performanta") {
    // performanța are două fețe: engagement (percentila din dosar) și views (percentila calculată aici)
    const d = norm(req.desired);
    const wantsEr = /(engag|interact|implicar|comunitat|reacti|like|coment)/.test(d);
    const wantsViews = /(view|vizualiz|reach|vizibil|acoperir|audienta mare|vazut)/.test(d);
    const pv = m ? percentileOf(m.medianViews, [...db.metrics.values()].map((x) => x.medianViews)) : p;
    if (wantsViews && !wantsEr) p = pv;
    else if (!wantsEr) p = round((p + pv) / 2, 2);
    const er = `engagement ${(val * 100).toFixed(1)}% (peste ${pctText(v.percentile)} din creatori)`;
    const views = m ? `mediana views ${fmtK(m.medianViews)} (peste ${pctText(pv)})` : "";
    reason = wantsViews && !wantsEr ? `${views || er}.` : wantsEr && !wantsViews ? `${er[0].toUpperCase()}${er.slice(1)}.` : `${er[0].toUpperCase()}${er.slice(1)}${views ? `, ${views}` : ""}.`;
  } else if (req.criterion_id === "crestere") {
    reason = `Views pe ultimele 10 clipuri ${val >= 0 ? "+" : ""}${(val * 100).toFixed(0)}% față de cele 10 dinainte (peste ${pctText(p)} din creatori).`;
  } else if (req.criterion_id === "frecventa_postari") {
    reason = `${val.toFixed(1)} clipuri pe săptămână în ultimele 8 săptămâni (peste ${pctText(p)} din creatori).`;
  } else {
    reason = `Valoarea ${val} (peste ${pctText(p)} din creatori).`;
  }
  const dir = directed(p, req.desired);
  return { match: round(Math.max(0.05, Math.min(0.95, 0.1 + 0.85 * dir.p)), 2), reason: reason.replace(/\.$/, `${dir.note}.`), video_ids: ids };
}

// ---------------------------------------------------------------------------
// Componentele în plus: publicul țintă și mărimea contului

const TIERS: FollowerTier[] = ["nano", "micro", "mediu", "mare"];

function tierPart(c: CampaignRow, influencerId: number): { part: FitPart; basis: Basis } | null {
  const wanted = [...new Set(c.parsed.follower_tiers ?? [])];
  if (!wanted.length || wanted.length === TIERS.length) return null; // gol sau toate = oricare
  const followers = influencerById(influencerId)?.followers ?? 0;
  const asked = wanted.join(", ");
  if (!followers || followers <= 0)
    return {
      part: { criterion_id: "marime_cont", match: MISSING, weight: TIER_W, video_ids: [], reason: `Nu știm câți urmăritori are contul; brief-ul cere conturi ${asked}.` },
      basis: "lipsa",
    };
  const tier = followerTierOf(followers);
  const dist = Math.min(...wanted.map((t) => Math.abs(TIERS.indexOf(t) - TIERS.indexOf(tier))));
  const match = dist === 0 ? 0.95 : dist === 1 ? 0.5 : 0.15;
  return {
    part: { criterion_id: "marime_cont", match, weight: TIER_W, video_ids: [], reason: `${fmtK(followers)} urmăritori (cont ${tier}); brief-ul cere conturi ${asked}.` },
    basis: "calcul",
  };
}

// ---------------------------------------------------------------------------
// Riscul

export interface RiskInfo {
  risk: number;
  own: { criterion_id: string | null; condition: string; severity: number; confidence: number; video_ids: string[]; hard: boolean; verified: boolean } | null;
}

export function riskOf(c: CampaignRow, influencerId: number): RiskInfo {
  let best: RiskInfo = { risk: 0, own: null };
  const consider = (risk: number, own: NonNullable<RiskInfo["own"]>) => {
    if (risk > best.risk) best = { risk: round(risk), own };
  };
  for (const ex of c.parsed.excluded) {
    if (ex.criterion_id === "autenticitate") {
      const anomaly = db.metrics.get(influencerId)?.anomalyScore ?? 0;
      consider(ex.severity * anomaly, { criterion_id: "autenticitate", condition: ex.condition, severity: ex.severity, confidence: anomaly, video_ids: [], hard: false, verified: true });
      continue;
    }
    if (ex.criterion_id) continue; // alt criteriu nu e permis în excluded (02)
    // steagul standard (alcool, pariuri, ...) și mărcile numite întregi, din parsare: clipSearch le caută mai precis decât condiția brută
    const r = conditionMatches(influencerId, ex.condition, { flagKey: ex.flag_key ?? null, brands: ex.brands ?? [] });
    if (!r.matches.length) continue;
    // excludere hard: o potrivire recentă (fereastra din condiție sau 90 de zile) pune scorul pe 0
    // doar o dovadă verificată exclude: o potrivire „ambiguu” (cuvânt găsit, neconfirmat de model sau de un om) scade
    // scorul după încredere, dar nu pune pe nimeni pe 0 pentru o acuzație neverificată
    const recent = r.matches.some((m) => m.evidence_type !== "ambiguu" && Date.now() - Date.parse(m.posted_at) <= (r.windowDays ?? 90) * DAY);
    const hard = ex.hard && recent;
    // potrivirile „ambiguu” nu se adună până aproape de certitudine (5 cuvinte găsite ar da 0.83): neverificate, contează
    // cel mult cât una singură; altfel creatorii care postează mult pe temă (mâncare → „bere”) coboară din clasament
    const verified = r.matches.filter((m) => m.evidence_type !== "ambiguu");
    const confidence = Math.max(confidenceOf(verified), Math.min(CERTAINTY.ambiguu, r.confidence));
    consider(hard ? 1 : ex.severity * confidence, {
      criterion_id: null,
      condition: ex.condition,
      severity: ex.severity,
      confidence,
      video_ids: r.matches.map((m) => m.video_id),
      hard,
      verified: verified.length > 0,
    });
  }
  return best;
}

// ---------------------------------------------------------------------------
// Explicația

const nameOf = (id: string) => PSEUDO_CRITERIA[id] ?? criterionById(id)?.name ?? id;
const sentence = (s: string) => s.trim().replace(/[.;\s]+$/, "");

function explanationText(
  fitBreakdown: FitPart[],
  basis: Map<string, Basis>,
  fit: number,
  risk: RiskInfo,
  penalties: ScoreRow["explanation"]["penalties"],
) {
  const level = fit >= 0.7 ? "mare" : fit >= 0.5 ? "medie" : "slabă";
  const known = fitBreakdown.filter((f) => basis.get(f.criterion_id) !== "lipsa");
  const strong = [...known].filter((f) => f.match >= 0.5).sort((a, b) => b.match * b.weight - a.match * a.weight).slice(0, 2);
  const weak = [...known]
    .filter((f) => f.match < 0.4 && f.weight >= 0.4 && !strong.includes(f))
    .sort((a, b) => a.match * b.weight - b.match * a.weight)
    .slice(0, 1);
  const say = (f: FitPart) => `${nameOf(f.criterion_id)} ${f.match.toFixed(2)}${f.reason ? `: ${sentence(f.reason)}` : ""}.`;
  const parts = [fitBreakdown.length ? `Potrivire ${level} (${fit.toFixed(2)}).` : "Brief-ul nu are criterii cerute."];
  if (strong.length) parts.push(...strong.map(say));
  for (const f of weak) parts.push(`Slab la ${say(f)}`);
  if (risk.own?.hard) parts.push(`Excludere hard: „${risk.own.condition}” (${risk.own.video_ids.length} clipuri), scor 0.`);
  else if (risk.own && risk.risk >= RISK_MIN)
    parts.push(
      risk.own.criterion_id === "autenticitate"
        ? `Risc propriu ${risk.risk.toFixed(2)}: anomalii de engagement, exclus în brief.`
        : `Risc propriu ${risk.risk.toFixed(2)}: „${risk.own.condition}” în ${risk.own.video_ids.length} clipuri.`,
    );
  for (const p of penalties) {
    const h = influencerById(p.neighbor_id)?.handle;
    parts.push(`${p.delta.toFixed(2).replace("-", "−")}: apare cu ${h} în ${p.video_ids.length} clipuri; la ${h}: ${p.reason}.`);
  }
  const missing = fitBreakdown.filter((f) => basis.get(f.criterion_id) === "lipsa").map((f) => nameOf(f.criterion_id));
  const words = fitBreakdown.filter((f) => basis.get(f.criterion_id) === "cuvinte").map((f) => nameOf(f.criterion_id));
  if (missing.length) parts.push(`Fără informații (contează ca ${MISSING.toFixed(2)}): ${missing.join(", ")}.`);
  if (words.length) parts.push(`Estimat din cuvinte, de confirmat: ${words.join(", ")}.`);
  return parts.join(" ");
}

// ---------------------------------------------------------------------------
// Scorul

/** Cel mult atâția creatori trec la fit-ul cu modelul, aleși după potrivirea pe nișă din cod. */
const CANDIDATES_MAX = 20;
/** Pragul pentru candidați: puțin sub NICHE_MIN, ca modelul să poată ridica un creator pe care cuvintele îl subestimează. */
const CANDIDATE_MIN = 0.35;

/**
 * Creatorii care merită fit-ul cu modelul: potrivirea pe nișă din cod (fără model) de cel puțin CANDIDATE_MIN, cei mai
 * buni CANDIDATES_MAX. null = toți (o listă aleasă de un om sau un brief fără nișă).
 */
export function nicheCandidates(c: CampaignRow): number[] | null {
  const req = c.parsed.required.find((r) => r.criterion_id === "nisa_teme");
  if (!req || c.included_influencers?.length) return null;
  const excluded = new Set(c.excluded_influencers ?? []);
  return db.influencers
    .filter((i) => i.is_analyzed && !excluded.has(i.id))
    .map((i) => ({ id: i.id, m: wordMatch(i.id, req)?.match ?? 0 }))
    .filter((x) => x.m >= CANDIDATE_MIN)
    .sort((a, b) => b.m - a.m)
    .slice(0, CANDIDATES_MAX)
    .map((x) => x.id);
}

/** Recalculează și salvează scorurile unei campanii (campaign_scores). */
export function scoreCampaign(c: CampaignRow): ScoreRow[] {
  const excluded = new Set(c.excluded_influencers ?? []);
  const included = c.included_influencers?.length ? new Set(c.included_influencers) : null;
  const analyzed = db.influencers.filter((i) => i.is_analyzed && !excluded.has(i.id) && (!included || included.has(i.id)));
  const risks = new Map(analyzed.map((i) => [i.id, riskOf(c, i.id)]));
  const rows: ScoreRow[] = analyzed.map((inf) => {
    const basis = new Map<string, Basis>();
    const fitted = fitOf(c.id, inf.id);
    const fitBreakdown: FitPart[] = c.parsed.required.map((req) => {
      const crit = criterionById(req.criterion_id);
      const base = { criterion_id: req.criterion_id, weight: req.weight };
      const model = crit?.source !== "computed" ? fitted?.criteria[req.criterion_id] : undefined;
      if (model) {
        basis.set(req.criterion_id, "model");
        const ids = model.video_ids.length ? model.video_ids : (entryOf(inf.id, req.criterion_id)?.evidence ?? []).map((x) => x.video_id);
        return { ...base, match: round(model.match, 2), video_ids: ids.slice(0, 3), reason: model.reason };
      }
      const r = crit?.source === "computed" ? computedMatch(inf.id, req) : wordMatch(inf.id, req);
      if (!r) {
        basis.set(req.criterion_id, "lipsa");
        return { ...base, match: MISSING, video_ids: [], reason: `Nu sunt informații despre ${nameOf(req.criterion_id)} în clipurile citite.` };
      }
      basis.set(req.criterion_id, crit?.source === "computed" ? "calcul" : "cuvinte");
      return { ...base, ...r };
    });
    // publicul țintă: doar din fit.ts (modelul estimează publicul din comentarii); fără model nu se ghicește
    if (fitted?.audience) {
      basis.set("public_tinta", "model");
      const a = fitted.audience;
      fitBreakdown.push({
        criterion_id: "public_tinta",
        match: round(a.match, 2),
        weight: AUDIENCE_W,
        video_ids: [],
        reason: a.evidence ? `${sentence(a.reason)} („${a.evidence}”).` : a.reason,
      });
    }
    const tier = tierPart(c, inf.id);
    if (tier) {
      basis.set("marime_cont", tier.basis);
      fitBreakdown.push(tier.part);
    }
    const unverified = fitBreakdown.filter((f) => ["lipsa", "cuvinte"].includes(basis.get(f.criterion_id)!)).map((f) => f.criterion_id);
    // nișa e ce cere brief-ul în primul rând: cântărește cel puțin cât toate celelalte componente la un loc, altfel un brief
    // cu multe criterii (ton, performanță, frecvență, public) urcă primii creatori fără niciun clip pe temă
    const niche = fitBreakdown.find((f) => f.criterion_id === "nisa_teme");
    if (niche) niche.weight = round(Math.max(niche.weight, fitBreakdown.reduce((s, f) => s + (f === niche ? 0 : f.weight), 0)), 2);

    const wsum = fitBreakdown.reduce((s, f) => s + f.weight, 0);
    const fit = wsum ? round(fitBreakdown.reduce((s, f) => s + f.weight * f.match, 0) / wsum) : 0.5;
    const risk = risks.get(inf.id)!;

    let prod = 1;
    const neighbors: { id: number; w: number; r: RiskInfo }[] = [];
    for (const other of analyzed) {
      if (other.id === inf.id) continue;
      const edge = edgeOf(inf.id, other.id);
      const r = risks.get(other.id)!;
      // un risc doar din cuvinte neconfirmate („ambiguu”) nu se propagă la vecini: ar pedepsi un om pentru o acuzație neverificată despre altul
      if (!edge || edge.weight < W_MIN || r.risk < RISK_MIN || !r.own?.verified) continue;
      prod *= 1 - edge.weight * r.risk;
      neighbors.push({ id: other.id, w: edge.weight, r });
    }
    const penalty = round(1 - prod);
    const score = round(fit * (1 - risk.risk) * (1 - c.lambda * penalty));
    const penalties = neighbors
      .map((n) => ({
        neighbor_id: n.id,
        w: n.w,
        neighbor_risk: n.r.risk,
        delta: round(-fit * (1 - risk.risk) * c.lambda * n.w * n.r.risk, 2),
        reason: n.r.own?.criterion_id === "autenticitate" ? "anomalii de engagement" : `„${n.r.own?.condition}”`,
        video_ids: [...new Set(interactionsBetween(inf.id, n.id).map((i) => i.video_id))],
      }))
      .sort((a, b) => a.delta - b.delta);
    return {
      campaign_id: c.id,
      influencer_id: inf.id,
      fit,
      risk: risk.risk,
      penalty,
      score,
      unverified,
      explanation: {
        fit_breakdown: fitBreakdown,
        own_risk:
          risk.own && risk.risk > 0
            ? { criterion_id: risk.own.criterion_id, condition: risk.own.condition, severity: risk.own.severity, confidence: risk.own.confidence, video_ids: risk.own.video_ids }
            : null,
        penalties,
        text: explanationText(fitBreakdown, basis, fit, risk, penalties),
      },
    };
  });
  const kept = included ? rows : rows.filter((r) => (r.explanation.fit_breakdown.find((f) => f.criterion_id === "nisa_teme")?.match ?? 1) >= NICHE_MIN);
  db.scores = db.scores.filter((s) => s.campaign_id !== c.id).concat(kept);
  return kept.sort((a, b) => b.score - a.score);
}

export const scoresOf = (campaignId: number) =>
  db.scores.filter((s) => s.campaign_id === campaignId).sort((a, b) => b.score - a.score);

export const scoreOf = (campaignId: number, influencerId: number) =>
  db.scores.find((s) => s.campaign_id === campaignId && s.influencer_id === influencerId);

/** Mărimea implicită a echipei: cât cere brief-ul („top 10”), altfel 4. */
export const teamSizeOf = (campaignId: number) => db.campaigns.find((c) => c.id === campaignId)?.parsed.team_size ?? 4;

/** Selecția greedy a echipei: Obiectiv(S) = Σ score_i + β Σ w_ij. Fără k, cât cere brief-ul (teamSizeOf). */
export function teamOf(campaignId: number, k: number = teamSizeOf(campaignId)) {
  const candidates = scoresOf(campaignId).filter((s) => s.score >= 0.3);
  if (!candidates.length) return null;
  const S = [candidates[0]];
  const w = (a: number, b: number) => edgeOf(a, b)?.weight ?? 0;
  while (S.length < k) {
    let best: { s: ScoreRow; gain: number } | null = null;
    for (const c of candidates) {
      if (S.includes(c)) continue;
      const gain = c.score + BETA * S.reduce((acc, m) => acc + w(c.influencer_id, m.influencer_id), 0);
      if (!best || gain > best.gain) best = { s: c, gain };
    }
    if (!best) break;
    S.push(best.s);
  }
  let objective = S.reduce((a, s) => a + s.score, 0);
  const internal: EdgeRow[] = [];
  for (let i = 0; i < S.length; i++)
    for (let j = i + 1; j < S.length; j++) {
      const e = edgeOf(S[i].influencer_id, S[j].influencer_id);
      if (e && e.weight > 0) {
        objective += BETA * e.weight;
        internal.push(e);
      }
    }
  return { members: S, internal, objective: round(objective) };
}

/** Penalizează muchia (a, b) scorul unuia dintre capete, pentru campanie? */
export function isPenalizing(campaignId: number, a: number, b: number) {
  return [scoreOf(campaignId, a), scoreOf(campaignId, b)].some(
    (s, idx) => s?.explanation.penalties.some((p) => p.neighbor_id === (idx === 0 ? b : a)) ?? false,
  );
}
