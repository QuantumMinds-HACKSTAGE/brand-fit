"use client";

// De ce are un cont scorul acesta: din ce pornește, ce îl scade și clipurile din spate (plan-graf, „Explicabilitate”).
// Se folosește și în panoul îngust de lângă graf, deci se așază după lățimea lui (@container), nu după ecran.

import Link from "next/link";
import type { ReactNode } from "react";
import { count } from "@/components/home/signals";
import { Avatar } from "@/components/visual";
import { fmtScore } from "@/lib/format";
import { useCriteriaNames } from "../ui";
import { ClipThumbs } from "./ClipThumbs";
import { conditionLabel, explain, isExcluded, riskReason, type ScoreLike } from "./risk";

export type { ScoreLike } from "./risk";

const weightLabel = (w: number) => (w >= 0.75 ? "contează mult" : w >= 0.45 ? "contează mediu" : "contează puțin");

/** Un pas din calcul: bara arată bucata rămasă sau pierdută, pe aceeași scară de la 0 la 1. */
function Step({ label, value, from, to, className, strong }: { label: string; value: string; from: number; to: number; className: string; strong?: boolean }) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 gap-y-1 @md:grid-cols-[13rem_1fr_3rem] @md:items-center">
      <dt className={strong ? "font-semibold" : ""}>{label}</dt>
      <dd className={`text-right tabular-nums @md:col-start-3 @md:row-start-1 ${strong ? "font-semibold" : ""}`}>{value}</dd>
      <div className="relative col-span-2 h-2 rounded-sm bg-wash @md:col-span-1 @md:col-start-2 @md:row-start-1" aria-hidden>
        <div className={`absolute inset-y-0 rounded-sm ${className}`} style={{ left: `${from * 100}%`, width: `${Math.max(0, to - from) * 100}%` }} />
      </div>
    </div>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <h4 className="mb-2 text-sm font-semibold text-ink">{title}</h4>
    {children}
  </section>
);

const minus = (x: number) => (x < 0.005 ? "0" : `−${x.toFixed(2)}`);

export function ScoreExplanation({
  result,
  lambda,
  handles,
}: {
  result: ScoreLike;
  lambda?: number;
  handles?: Map<string, string>;
  videoUrls?: Map<string, string>;
}) {
  const name = useCriteriaNames();
  const ex = explain(result);
  if (!ex) return <p className="text-sm text-muted">Explicația acestui scor nu poate fi citită. Recalculează clasamentul.</p>;

  const afterRisk = result.fit * (1 - result.risk);
  const own = ex.own_risk && result.risk > 0 ? ex.own_risk : null;
  const reason = riskReason(result);
  const excluded = isExcluded(result);

  return (
    <div className="@container text-sm text-ink">
      <div className="space-y-6">
        <dl className="space-y-2.5">
          <Step label="Potrivire cu brief-ul" value={fmtScore(result.fit)} from={0} to={result.fit} className="bg-cobalt" />
          <Step label="Scade pentru ce brief-ul exclude" value={minus(result.fit - afterRisk)} from={afterRisk} to={result.fit} className={reason?.proven ? "bg-flag" : "bg-check-fill"} />
          <Step label="Scade pentru legături" value={minus(afterRisk - result.score)} from={result.score} to={afterRisk} className="bg-muted/50" />
          <Step label={excluded ? "Scor: exclus" : "Scor"} value={fmtScore(result.score)} from={0} to={result.score} className="bg-ink" strong />
        </dl>

        <Section title="Potrivirea cu ce cere brief-ul">
          {ex.fit_breakdown.length === 0 && <p className="text-muted">Brief-ul nu cere nimic anume, așa că toți pornesc de la 0.50.</p>}
          <ul className="space-y-4">
            {ex.fit_breakdown.map((f) => {
              const unknown = result.unverified.includes(f.criterion_id);
              return (
                <li key={f.criterion_id}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span>
                      <span className="font-medium">{name(f.criterion_id)}</span> <span className="text-muted">{weightLabel(f.weight)}</span>
                    </span>
                    <span className="tabular-nums">{fmtScore(f.match)}</span>
                  </div>
                  {/* motivul spune deja cazul: din model, din metrici, estimat din cuvinte sau fără informații */}
                  {f.reason && <p className={`mt-0.5 ${unknown ? "text-check" : "text-muted"}`}>{unknown ? `De confirmat. ${f.reason}` : f.reason}</p>}
                  {unknown && !f.reason && <p className="text-check">De confirmat: clipurile nu spun destul despre asta. Contează ca {fmtScore(f.match)}.</p>}
                  {f.video_ids.length > 0 && (
                    <div className="mt-1.5">
                      <ClipThumbs ids={f.video_ids} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Section>

        <Section title="Ce exclude brief-ul">
          {own ? (
            <>
              <p>
                <span className="font-medium">{conditionLabel(own)}</span>
                {own.criterion_id === "autenticitate"
                  ? ": reacțiile arată neobișnuit față de vizualizări. E un motiv să întrebi, nu o dovadă."
                  : ` apare în ${count(new Set(own.video_ids).size, "clip", "clipuri")}.`}{" "}
                {excluded && "Brief-ul spune că asta scoate contul din clasament."}
              </p>
              {own.criterion_id !== "autenticitate" && !reason?.proven && <p className="text-check">De verificat: pot fi doar cuvinte găsite automat. Deschide clipurile înainte de o decizie.</p>}
              <div className="mt-2">
                <ClipThumbs ids={own.video_ids} />
              </div>
            </>
          ) : (
            <p className="text-muted">Nimic din ce exclude brief-ul nu a fost găsit în clipurile citite. Asta înseamnă „negăsit”, nu „sigur”.</p>
          )}
        </Section>

        {ex.penalties.length > 0 && (
          <Section title="Conturi apropiate la care s-a găsit ceva exclus">
            <ul className="space-y-4">
              {ex.penalties.map((p) => {
                const handle = handles?.get(String(p.neighbor_id)) ?? String(p.neighbor_id);
                const shared = new Set(p.video_ids).size;
                return (
                  <li key={p.neighbor_id} className="flex gap-3">
                    <Avatar handle={handle} size={40} />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <p>
                        <Link href={`/influencer/${p.neighbor_id}`} className="font-medium text-cobalt hover:underline">
                          @{handle}
                        </Link>{" "}
                        apare cu el în {count(shared, "clip", "clipuri")}. La @{handle}: {p.reason}. <span className="whitespace-nowrap text-muted">Scade cu {Math.abs(p.delta).toFixed(2)}.</span>
                      </p>
                      <ClipThumbs ids={p.video_ids} max={4} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </Section>
        )}

        <details className="text-muted">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-muted hover:text-ink md:min-h-0">Calculul exact</summary>
          <p className="mt-1 tabular-nums">
            {fmtScore(result.fit)} × (1 − {fmtScore(result.risk)}) × (1 − {lambda != null ? lambda.toFixed(1) : "λ"} × {fmtScore(result.penalty)}) = {fmtScore(result.score)}
          </p>
          {own && (
            <p>
              Riscul {fmtScore(result.risk)}: gravitatea {own.severity.toFixed(1)} × încrederea în dovezi {own.confidence.toFixed(2)}
              {excluded && ", ridicat la 1 de excludere"}.
            </p>
          )}
          {ex.penalties.length > 0 && <p>Legăturile: 1 − produsul (1 − apropierea × riscul vecinului), doar pentru vecinii direcți. {ex.penalties.map((p) => `${p.w.toFixed(2)} × ${p.neighbor_risk.toFixed(2)}`).join("; ")}.</p>}
          {ex.text && <p className="mt-1">{ex.text}</p>}
        </details>
      </div>
    </div>
  );
}
