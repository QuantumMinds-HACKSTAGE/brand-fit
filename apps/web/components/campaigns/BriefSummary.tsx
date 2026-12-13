"use client";

// Brief-ul unei campanii pe înțeles: textul, ce se caută și ce se exclude, cu oamenii la care s-a găsit fiecare condiție.

import { type FollowerTier, ParsedBrief } from "@brand-fit/shared";
import Link from "next/link";
import { CreatorPhoto } from "@/components/home/CreatorPhoto";
import { count } from "@/components/home/signals";
import { fmtScore } from "@/lib/format";
import { Avatar } from "../visual";
import type { CriterionOption } from "./ParsedBriefEditor";
import type { RankingRow } from "./Ranking";
import { explain } from "./risk";

const TIER_LABEL: Record<FollowerTier, string> = { nano: "nano (sub 10 mii)", micro: "micro (10–100 mii)", mediu: "medii (100–500 mii)", mare: "mari (peste 500 mii)" };

/** Publicul țintă într-o frază: „18–30 ani, femei, interesați de skincare, frumusețe”. */
function audienceText(p: ParsedBrief) {
  const a = p.audience;
  if (!a) return "";
  const gender = a.gender === "feminin" ? "femei" : a.gender === "masculin" ? "bărbați" : null;
  return [a.age_range ? `${a.age_range.replace("-", "–")} ani` : null, gender, a.interests?.length ? `interesați de ${a.interests.join(", ")}` : null].filter(Boolean).join(", ");
}

const severityLabel = (x: number) => (x >= 0.75 ? "Scade mult scorul" : x >= 0.45 ? "Scade scorul" : "Scade puțin scorul");

export function BriefSummary({ brief, parsed, criteria, scores, onEdit }: { brief: string; parsed: unknown; criteria: CriterionOption[]; scores: RankingRow[]; onEdit: () => void }) {
  const p = ParsedBrief.safeParse(parsed);
  const name = (id: string) => criteria.find((c) => c.id === id)?.name ?? id;
  return (
    <div className="space-y-8">
      <section>
        <h2 className="text-lg font-semibold text-ink">Brief</h2>
        <p className="mt-2 text-sm leading-relaxed whitespace-pre-line text-ink">{brief}</p>
      </section>

      {p.success && (
        <>
          {p.data.parsed_by === "euristic" && (
            <p className="rounded-lg bg-check-soft px-3 py-2 text-sm text-check">
              Brief-ul a fost citit fără model, după cuvinte-cheie. Verifică ce se caută și ce se exclude, apoi corectează dacă e nevoie.
            </p>
          )}
          <section>
            <h3 className="text-base font-semibold text-ink">Ce se caută</h3>
            <dl className="mt-2 space-y-2 text-sm">
              {p.data.required.map((r, i) => (
                <div key={i}>
                  <dt className="text-muted">{name(r.criterion_id)}</dt>
                  <dd className="text-ink">{r.desired || "orice"}</dd>
                </div>
              ))}
              {audienceText(p.data) && (
                <div>
                  <dt className="text-muted">Publicul campaniei</dt>
                  <dd className="text-ink">{audienceText(p.data)}</dd>
                </div>
              )}
              {!!p.data.follower_tiers?.length && (
                <div>
                  <dt className="text-muted">Mărimea conturilor</dt>
                  <dd className="text-ink">{p.data.follower_tiers.map((t) => TIER_LABEL[t]).join(", ")}</dd>
                </div>
              )}
              {p.data.team_size != null && (
                <div>
                  <dt className="text-muted">Câți creatori</dt>
                  <dd className="text-ink">{p.data.team_size}</dd>
                </div>
              )}
              {!p.data.required.length && <p className="text-muted">Nimic anume. Toți pornesc de la aceeași potrivire.</p>}
            </dl>
          </section>

          <section>
            <h3 className="text-base font-semibold text-ink">Ce se exclude</h3>
            {p.data.excluded.length === 0 && <p className="mt-2 text-sm text-muted">Brief-ul nu exclude nimic.</p>}
            <ul className="mt-2 divide-y divide-line">
              {p.data.excluded.map((x, i) => (
                <Exclusion key={i} condition={x.condition} note={x.hard ? "Scoate contul din clasament" : severityLabel(x.severity)} hits={hitsOf(scores, x.condition, x.criterion_id)} />
              ))}
            </ul>
          </section>
        </>
      )}

      <button onClick={onEdit} className="h-11 w-full rounded-full bg-wash text-sm font-medium text-ink hover:bg-line md:w-auto md:px-5">
        Corectează ce am înțeles
      </button>
    </div>
  );
}

/** Conturile la care condiția e cel mai mare risc. */
function hitsOf(scores: RankingRow[], condition: string, criterionId: string | null) {
  return scores
    .filter((s) => {
      const own = explain(s)?.own_risk;
      return own && s.risk > 0 && (criterionId ? own.criterion_id === criterionId : own.condition === condition);
    })
    .sort((a, b) => b.risk - a.risk);
}

function Exclusion({ condition, note, hits }: { condition: string; note: string; hits: RankingRow[] }) {
  const head = (
    <>
      <span className="block font-medium text-ink">{condition.charAt(0).toUpperCase() + condition.slice(1)}</span>
      <span className="block text-muted">{note}</span>
    </>
  );
  if (!hits.length)
    return (
      <li className="py-3 text-sm">
        {head}
        <span className="block text-muted">Negăsită ca risc principal la niciun cont.</span>
      </li>
    );
  return (
    <li className="text-sm">
      <details className="group">
        <summary className="cursor-pointer list-none py-3 [&::-webkit-details-marker]:hidden">
          {head}
          <span className="mt-2 flex items-center gap-2 group-open:hidden">
            <span className="flex gap-1">
              {hits.slice(0, 5).map((s) => (
                <CreatorPhoto key={s.influencer.id} handle={s.influencer.handle} name={s.influencer.displayName} className="w-9 rounded-md" />
              ))}
            </span>
            <span className="font-medium text-cobalt">{hits.length > 5 ? `și încă ${hits.length - 5}` : "Vezi cine"}</span>
          </span>
          <span className="mt-1 hidden font-medium text-cobalt group-open:block">Ascunde</span>
        </summary>
        <p className="pb-1 text-muted">Cel mai mare risc la {count(hits.length, "cont", "conturi")}, de la 0 la 1:</p>
        <ul className="pb-3">
          {hits.map((s) => (
            <li key={s.influencer.id}>
              <Link href={`/influencer/${s.influencer.id}`} className="flex min-h-11 items-center gap-2.5 hover:underline">
                <Avatar handle={s.influencer.handle} name={s.influencer.displayName} size={30} />
                <span className="min-w-0 flex-1 truncate">{s.influencer.displayName || s.influencer.handle}</span>
                <span className="text-muted tabular-nums">{fmtScore(s.risk)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}
