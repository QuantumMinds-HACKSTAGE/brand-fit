"use client";

import Link from "next/link";
import { ScoreExplanation as ExplanationSchema } from "@brand-fit/shared";
import { fmtScore, RISK_THRESHOLD } from "@/lib/format";
import { Hint, Pill, ScoreBar, VideoChips, useCriteriaNames } from "../ui";

export interface ScoreLike {
  fit: number;
  risk: number;
  penalty: number;
  score: number;
  unverified: string[];
  explanation: unknown;
}

/** Descompunerea scorului până la clipuri (plan-graf: „Explicabilitate”). Cifrele vin din API; doar `text` e scris de LLM. */
export function ScoreExplanation({
  result,
  lambda,
  handles,
  videoUrls,
}: {
  result: ScoreLike;
  lambda?: number;
  handles?: Map<string, string>;
  videoUrls?: Map<string, string>;
}) {
  const name = useCriteriaNames();
  const parsed = ExplanationSchema.safeParse(result.explanation);
  if (!parsed.success) {
    return <pre className="overflow-auto rounded bg-slate-50 p-2 text-xs text-slate-600">{JSON.stringify(result.explanation, null, 2)}</pre>;
  }
  const ex = parsed.data;

  return (
    <div className="space-y-4 text-sm">
      {ex.text && <p className="rounded-lg bg-slate-50 px-3 py-2 leading-relaxed text-slate-800">{ex.text}</p>}

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-slate-600">
        <span>fit {fmtScore(result.fit)}</span>
        <span>× (1 − risc {fmtScore(result.risk)})</span>
        <span>
          × (1 − {lambda != null ? `λ ${lambda.toFixed(1)}` : "λ"} × penalizare {fmtScore(result.penalty)})
        </span>
        <span className="font-semibold text-slate-900">= {fmtScore(result.score)}</span>
      </div>

      <div>
        <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Potrivire pe criterii</h4>
        <ul className="space-y-2">
          {ex.fit_breakdown.map((f) => {
            const unverified = result.unverified.includes(f.criterion_id);
            return (
              <li key={f.criterion_id} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-slate-800">{name(f.criterion_id)}</span>
                  <span className="text-xs text-slate-400">pondere {f.weight.toFixed(1)}</span>
                  {unverified && <Pill tone="amber">neverificat</Pill>}
                </div>
                <span className="text-right font-mono text-xs tabular-nums text-slate-700">{fmtScore(f.match)}</span>
                <ScoreBar value={f.match} className="col-span-2" color={unverified ? "#f59e0b" : undefined} />
                {!unverified && <VideoChips ids={f.video_ids} urls={videoUrls} max={3} />}
              </li>
            );
          })}
          {ex.fit_breakdown.length === 0 && <li className="text-slate-400">Brief-ul nu are criterii cerute.</li>}
        </ul>
      </div>

      <div>
        <h4 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
          Risc propriu
          <Hint text="Cea mai gravă condiție exclusă din brief găsită în clipuri: severitate × încredere. Încrederea vine din tipul dovezilor (reclamă marcată 1.0 … ambiguu 0.3), cu decay la 90 de zile. O excludere hard cu o potrivire recentă pune scorul pe 0." />
        </h4>
        {ex.own_risk && result.risk > 0 ? (
          <div className={`rounded-lg border px-3 py-2 ${result.risk >= RISK_THRESHOLD ? "border-rose-200 bg-rose-50" : "border-slate-200"}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-slate-800">
                {ex.own_risk.criterion_id ? name(ex.own_risk.criterion_id) : `„${ex.own_risk.condition}”`}
              </span>
              {result.risk >= 1 && <Pill tone="rose">excludere hard</Pill>}
              <span className="ml-auto font-mono text-xs font-semibold text-rose-700">{fmtScore(result.risk)}</span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {ex.own_risk.criterion_id === "autenticitate"
                ? `scorul de anomalie ${ex.own_risk.confidence.toFixed(2)} × severitate ${ex.own_risk.severity.toFixed(1)}`
                : `găsit în ${new Set(ex.own_risk.video_ids).size} clipuri · severitate ${ex.own_risk.severity.toFixed(1)} × încredere ${ex.own_risk.confidence.toFixed(2)}`}
            </p>
            <div className="mt-1">
              <VideoChips ids={ex.own_risk.video_ids} urls={videoUrls} />
            </div>
          </div>
        ) : (
          <p className="text-slate-500">Nicio condiție exclusă din brief nu a fost găsită în clipuri. Asta înseamnă „negăsit”, nu „sigur”.</p>
        )}
      </div>

      <div>
        <h4 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
          Penalizări din vecini
          <Hint text="Doar riscul se propagă prin graf, un singur hop: vecinii cu apropiere w ≥ 0.2 și risc ≥ 0.3. penalizare = 1 − Π(1 − w × risc)." />
        </h4>
        {ex.penalties.length ? (
          <ul className="space-y-2">
            {ex.penalties.map((p) => (
              <li key={p.neighbor_id} className="rounded-lg border border-rose-200 bg-rose-50/60 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-rose-700">{p.delta.toFixed(2).replace("-", "−")}</span>
                  <Link href={`/influencer/${p.neighbor_id}`} className="font-medium text-slate-900 hover:underline">
                    @{handles?.get(p.neighbor_id) ?? p.neighbor_id}
                  </Link>
                  <span className="text-xs text-slate-500">
                    apropiere w {p.w.toFixed(2)} · riscul vecinului {p.neighbor_risk.toFixed(2)}
                  </span>
                </div>
                <p className="mt-0.5 text-slate-700">{p.reason}</p>
                <div className="mt-1">
                  <VideoChips ids={p.video_ids} urls={videoUrls} />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-slate-500">Niciun vecin apropiat (w ≥ 0.2) cu risc ≥ 0.3.</p>
        )}
      </div>
    </div>
  );
}
