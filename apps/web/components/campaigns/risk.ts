// Motivele din spatele unui scor, spuse simplu. Cifrele vin din explicația calculată de API.

import { ScoreExplanation as ExplanationSchema, type OwnRisk } from "@brand-fit/shared";
import { clips, count } from "@/components/home/signals";

export interface ScoreLike {
  fit: number;
  risk: number;
  penalty: number;
  score: number;
  unverified: string[];
  explanation: unknown;
}

/** Pragul de la care un cont intră în echipa propusă. */
export const CANDIDATE_MIN = 0.3;
export const TEAM_SIZE = 4;

/** O condiție marcată „exclude complet”, găsită recent, pune scorul pe 0. */
export const isExcluded = (s: ScoreLike) => s.score === 0 && s.risk >= 1;

export function explain(s: ScoreLike) {
  const p = ExplanationSchema.safeParse(s.explanation);
  return p.success ? p.data : null;
}

/**
 * Explicația nu spune tipul fiecărei dovezi, doar încrederea totală. Numai cu potriviri de cuvinte (0.3 fiecare),
 * încrederea nu poate trece de 1 − 0.7^n; peste prag, există sigur cel puțin o dovadă mai bună. Sub prag spunem „de verificat”.
 */
export function isProven(r: OwnRisk) {
  const n = new Set(r.video_ids).size;
  return r.criterion_id == null && n > 0 && r.confidence > 1 - 0.7 ** n + 0.002;
}

export const conditionLabel = (r: { criterion_id?: string | null; condition?: string | null }) => (r.criterion_id === "autenticitate" ? "Engagement neobișnuit" : `„${r.condition ?? ""}”`);

/** Riscul propriu într-un rând: ce s-a găsit, în câte clipuri și dacă mai trebuie verificat. */
export function riskReason(s: ScoreLike): { text: string; proven: boolean } | null {
  const own = explain(s)?.own_risk;
  if (!own || s.risk <= 0) return null;
  const proven = isProven(own);
  const n = new Set(own.video_ids).size;
  return { text: `${conditionLabel(own)}${n ? ` în ${clips(n)}` : ""}${proven ? "" : ", de verificat"}`, proven };
}

export const riskyLinks = (n: number) => `Apare cu ${count(n, "cont cu risc", "conturi cu risc")}`;
