"use client";

import { forwardRef, useState } from "react";
import { fmtDate } from "@/lib/format";
import { Pill, ScoreBar } from "../ui";

export interface DossierEntryView {
  criterion: { id: string; name: string; isRisk: boolean; source: string };
  status: string;
  text: string;
  confidence: number;
  updatedAt: string;
  evidence: { quote: string; video: { id: string; url: string; postedAt: string } }[];
}

/** O secțiune a dosarului (05-dosar-influencer.md): textul randat, apoi clipurile-dovadă. */
export const CriterionSection = forwardRef<HTMLElement, { entry: DossierEntryView; highlight?: boolean }>(function CriterionSection(
  { entry, highlight },
  ref,
) {
  const [all, setAll] = useState(false);
  const empty = entry.status === "FARA_INFORMATII" || entry.evidence.length === 0;
  const shown = all ? entry.evidence : entry.evidence.slice(0, 3);

  return (
    <section
      ref={ref}
      className={`rounded-xl border bg-white px-4 py-3 transition ${highlight ? "border-amber-300 ring-4 ring-amber-100" : "border-slate-200"}`}
    >
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-slate-900">{entry.criterion.name}</h3>
        {entry.criterion.isRisk && <Pill tone="rose">risc</Pill>}
        {entry.criterion.source === "COMPUTED" && <Pill tone="sky">calculat</Pill>}
        {highlight && <Pill tone="amber">schimbat</Pill>}
        {!empty && (
          <span className="ml-auto flex w-36 items-center gap-2 text-[11px] text-slate-500" title="min(1, dovezi/5) × 0.5^(zile de la ultima dovadă / 90)">
            încredere
            <ScoreBar value={entry.confidence} color="#0ea5e9" />
            <span className="tabular-nums">{entry.confidence.toFixed(2)}</span>
          </span>
        )}
      </header>

      <p className={`mt-1.5 text-sm leading-relaxed ${empty ? "italic text-slate-400" : "text-slate-700"}`}>{entry.text}</p>

      {!empty && (
        <div className="mt-2">
          <ul className="space-y-1">
            {shown.map((ev, i) => (
              <li key={`${ev.video.id}-${i}`} className="flex items-baseline gap-2 text-xs">
                <a href={ev.video.url} target="_blank" rel="noreferrer" className="shrink-0 text-sky-700 hover:underline">
                  {fmtDate(ev.video.postedAt)} ↗
                </a>
                <span className="text-slate-500">{ev.quote}</span>
              </li>
            ))}
          </ul>
          {entry.evidence.length > 3 && (
            <button onClick={() => setAll(!all)} className="mt-1 text-xs text-slate-500 hover:text-slate-900">
              {all ? "mai puține" : `toate cele ${entry.evidence.length} dovezi`}
            </button>
          )}
        </div>
      )}
    </section>
  );
});
