// Scorarea, după plan-graf-influenceri.md:
// fit = Σ p_c m_c / Σ p_c; risk = max(severitate × încredere); penalty = 1 − Π(1 − w_ij risk_j); score = fit (1 − risk)(1 − λ penalty)
// În mock, m_c (pe care în API îl dă LLM-ul) se aproximează cu o potrivire de cuvinte între cerință și dosar.

import { BRAND_SAFETY_FLAGS, type CampaignRow, type EdgeRow, type ScoreRow } from "./data";
import {
  DAY,
  FLAG_LABELS,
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

const STOP = new Set(["fara", "sau", "pentru", "care", "este", "excesiv", "limbaj", "continut", "potrivit", "promoveaza", "ultimele", "zile"]);
const tokens = (s: string) => norm(s).split(/[^a-z0-9]+/).filter((t) => t.length >= 4 && !STOP.has(t));
const same = (a: string, b: string) => a.slice(0, 5) === b.slice(0, 5);

function matchScore(desired: string, haystack: string) {
  const d = norm(desired);
  const negPart = d.includes("fara ") ? d.slice(d.indexOf("fara ") + 5).split(",")[0] : "";
  const neg = negPart.split(/[^a-z0-9]+/).filter((t) => t.length >= 5 && t !== "limbaj" && t !== "excesiv");
  const pos = tokens(d.replace(negPart, ""));
  const hay = tokens(haystack);
  const hits = pos.filter((t) => hay.some((h) => same(t, h))).length;
  let m = 0.35 + 0.6 * Math.min(1, hits / Math.max(1, Math.min(2, pos.length)));
  if (neg.some((t) => hay.some((h) => same(t, h)))) m -= 0.4;
  return round(Math.max(0.05, Math.min(0.98, m)), 2);
}

const FLAG_SYNONYMS: Record<string, string[]> = {
  alcool: ["alcool"],
  pariuri: ["pariuri", "jocuri de noroc", "gambling"],
  violenta: ["violent"],
  continut_politic: ["politic"],
  controversa: ["controvers"],
  tutun_vape: ["tutun", "vape"],
  droguri: ["drog"],
  continut_sexual: ["sexual"],
};

export interface RiskInfo {
  risk: number;
  own: { criterion_id: string; severity: number; confidence: number; video_ids: string[]; item: string; hard: boolean } | null;
}

export function riskOf(c: CampaignRow, influencerId: number): RiskInfo {
  let best: RiskInfo = { risk: 0, own: null };
  for (const ex of c.parsed.excluded) {
    const cond = norm(ex.condition);
    const e = entryOf(influencerId, ex.criterion_id);
    const consider = (risk: number, item: string, confidence: number, video_ids: string[], hard: boolean) => {
      if (risk > best.risk) best = { risk: round(risk), own: { criterion_id: ex.criterion_id, severity: ex.severity, confidence, video_ids, item, hard } };
    };
    if (ex.criterion_id === "brand_safety" && e) {
      for (const flag of BRAND_SAFETY_FLAGS) {
        if (!FLAG_SYNONYMS[flag].some((s) => cond.includes(s))) continue;
        const ev = e.evidence.filter((x) => x.item === flag);
        if (!ev.length) continue;
        const conf = confidenceOf(ev);
        const recent = ev.some((x) => Date.now() - Date.parse(x.posted_at) <= 90 * DAY);
        consider(ex.hard && recent ? 1 : ex.severity * conf, FLAG_LABELS[flag], conf, ev.map((x) => x.video_id), ex.hard && recent);
      }
    } else if (ex.criterion_id === "colaborari_comerciale" && e) {
      const days = Number(/(\d+)\s*de\s*zile/.exec(cond)?.[1] ?? Infinity);
      const items = (e.value as { items?: { name: string }[] })?.items ?? [];
      for (const it of items) {
        if (!cond.includes(norm(it.name))) continue;
        const ev = e.evidence.filter((x) => x.item === it.name && Date.now() - Date.parse(x.posted_at) <= days * DAY);
        if (!ev.length) continue;
        const conf = confidenceOf(ev);
        consider(ex.hard ? 1 : ex.severity * conf, `promovează ${it.name}`, conf, ev.map((x) => x.video_id), ex.hard);
      }
    } else if (ex.criterion_id === "autenticitate") {
      const anomaly = db.metrics.get(influencerId)?.anomalyScore ?? 0;
      consider(ex.severity * anomaly, "anomalii de engagement", anomaly, [], false);
    }
  }
  return best;
}

function haystackOf(influencerId: number, criterionId: string) {
  const e = entryOf(influencerId, criterionId);
  if (!e || e.status === "fara_informatii") return null;
  const v = e.value as { items?: { name: string }[]; text?: string } | null;
  return [e.summary ?? "", v?.text ?? "", ...(v?.items?.map((i) => i.name) ?? [])].join(" ");
}

function explanationText(
  fitBreakdown: ScoreRow["explanation"]["fit_breakdown"],
  fit: number,
  risk: RiskInfo,
  penalties: ScoreRow["explanation"]["penalties"],
  unverified: string[],
) {
  const name = (id: string) => criterionById(id)?.name ?? id;
  const top = [...fitBreakdown].sort((a, b) => b.match * b.weight - a.match * a.weight).slice(0, 2).map((f) => name(f.criterion_id));
  const level = fit >= 0.7 ? "mare" : fit >= 0.5 ? "medie" : "slabă";
  const parts = [top.length ? `Potrivire ${level} pe ${top.join(" și ")}.` : "Brief-ul nu are criterii cerute."];
  if (risk.own?.hard) parts.push(`Excludere hard: ${risk.own.item} (${risk.own.video_ids.length} clipuri), scor 0.`);
  else if (risk.own && risk.risk >= RISK_MIN) parts.push(`Risc propriu ${risk.risk.toFixed(2)}: ${risk.own.item} (${risk.own.video_ids.length} clipuri).`);
  for (const p of penalties) {
    const h = influencerById(p.neighbor_id)?.handle;
    parts.push(`${p.delta.toFixed(2).replace("-", "−")}: colaborări cu ${h} (${p.video_ids.length} clipuri), ${p.reason}.`);
  }
  if (unverified.length) parts.push(`De verificat manual: ${unverified.map(name).join(", ")}.`);
  return parts.join(" ");
}

/** Recalculează și salvează scorurile unei campanii (campaign_scores). */
export function scoreCampaign(c: CampaignRow): ScoreRow[] {
  const analyzed = db.influencers.filter((i) => i.is_analyzed);
  const risks = new Map(analyzed.map((i) => [i.id, riskOf(c, i.id)]));
  const rows: ScoreRow[] = analyzed.map((inf) => {
    const unverified: string[] = [];
    const fitBreakdown = c.parsed.required.map((req) => {
      const hay = haystackOf(inf.id, req.criterion_id);
      if (hay === null) unverified.push(req.criterion_id);
      const e = entryOf(inf.id, req.criterion_id);
      return {
        criterion_id: req.criterion_id,
        match: hay === null ? 0.5 : matchScore(req.desired, hay),
        weight: req.weight,
        video_ids: (e?.evidence ?? []).slice(0, 3).map((x) => x.video_id),
      };
    });
    const wsum = fitBreakdown.reduce((s, f) => s + f.weight, 0);
    const fit = wsum ? round(fitBreakdown.reduce((s, f) => s + f.weight * f.match, 0) / wsum) : 0.5;
    const risk = risks.get(inf.id)!;

    let prod = 1;
    const neighbors: { id: number; w: number; r: RiskInfo }[] = [];
    for (const other of analyzed) {
      if (other.id === inf.id) continue;
      const edge = edgeOf(inf.id, other.id);
      const r = risks.get(other.id)!;
      if (!edge || edge.weight < W_MIN || r.risk < RISK_MIN) continue;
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
        reason: `${n.r.own?.criterion_id}: ${n.r.own?.item}`,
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
        own_risk: risk.own && risk.risk > 0 ? { criterion_id: risk.own.criterion_id, severity: risk.own.severity, confidence: risk.own.confidence, video_ids: risk.own.video_ids } : null,
        penalties,
        text: explanationText(fitBreakdown, fit, risk, penalties, unverified),
      },
    };
  });
  db.scores = db.scores.filter((s) => s.campaign_id !== c.id).concat(rows);
  return rows.sort((a, b) => b.score - a.score);
}

export const scoresOf = (campaignId: number) =>
  db.scores.filter((s) => s.campaign_id === campaignId).sort((a, b) => b.score - a.score);

export const scoreOf = (campaignId: number, influencerId: number) =>
  db.scores.find((s) => s.campaign_id === campaignId && s.influencer_id === influencerId);

/** Selecția greedy a echipei: Obiectiv(S) = Σ score_i + β Σ w_ij */
export function teamOf(campaignId: number, k: number) {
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
