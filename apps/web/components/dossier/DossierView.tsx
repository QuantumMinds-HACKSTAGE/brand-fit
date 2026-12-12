"use client";

import { useEffect, useRef } from "react";
import { CriterionSection, type DossierEntryView } from "./CriterionSection";

/** Dosarul: paragraful de sinteză, apoi câte o secțiune per criteriu, în ordinea din config; criteriile calculate la final. */
export function DossierView({ summary, entries, highlight }: { summary?: string | null; entries: DossierEntryView[]; highlight?: Set<string> }) {
  const refs = useRef(new Map<string, HTMLElement>());
  const firstHighlight = entries.find((e) => highlight?.has(e.criterion.id))?.criterion.id;

  useEffect(() => {
    if (firstHighlight) refs.current.get(firstHighlight)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [firstHighlight]);

  const llm = entries.filter((e) => e.criterion.source !== "COMPUTED");
  const computed = entries.filter((e) => e.criterion.source === "COMPUTED");
  const withInfo = llm.filter((e) => e.status !== "FARA_INFORMATII").length;

  const section = (e: DossierEntryView) => (
    <CriterionSection
      key={e.criterion.id}
      entry={e}
      highlight={highlight?.has(e.criterion.id)}
      ref={(el) => {
        if (el) refs.current.set(e.criterion.id, el);
        else refs.current.delete(e.criterion.id);
      }}
    />
  );

  return (
    <div className="space-y-4">
      {summary && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
          <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Sinteză</h2>
          <p className="text-[15px] leading-relaxed text-slate-800">{summary}</p>
          <p className="mt-2 text-xs text-slate-400">
            {withInfo} din {llm.length} criterii au dovezi. Fiecare afirmație de mai jos duce la clipul din care vine.
          </p>
        </div>
      )}
      <div className="space-y-2">{llm.map(section)}</div>
      {computed.length > 0 && (
        <>
          <h2 className="pt-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Criterii calculate din metrici</h2>
          <div className="space-y-2">{computed.map(section)}</div>
        </>
      )}
    </div>
  );
}
