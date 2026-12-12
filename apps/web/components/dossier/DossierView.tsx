"use client";

import { useEffect, useRef } from "react";
import { PROFILE_THEME_LABEL } from "@/lib/format";
import { Hint } from "../ui";
import { CriterionSection, criterionName, isEmptyEntry, type DossierEntryView } from "./CriterionSection";
import { CoverStrip, FoldSection } from "./parts";

export interface ProfileSentenceView {
  theme: string;
  text: string;
  videos: { id: string; url: string }[];
}

const CONFIDENCE_HINT =
  "Cât de bine e susținut criteriul, nu cât de bun e contul. O reclamă marcată cântărește 1, o mențiune explicită 0.8, ceva văzut doar în cadru 0.6, ceva ambiguu 0.3, iar fiecare dovadă se înjumătățește la 90 de zile. La cele calculate din metrici: clipuri folosite împărțit la 20.";

/**
 * Dosarul (05): descrierea profilului, propoziție cu propoziție, cu clipurile-sursă; apoi câte un rând per criteriu,
 * în ordinea din config, cu criteriile calculate la final. Dosarul nu conține risc: riscul ține de o campanie.
 */
export function DossierView({ profile, entries, highlight }: { profile: ProfileSentenceView[]; entries: DossierEntryView[]; highlight?: Set<string> }) {
  const refs = useRef(new Map<string, HTMLElement>());
  const firstHighlight = entries.find((e) => highlight?.has(e.criterion.id))?.criterion.id;

  useEffect(() => {
    if (firstHighlight) refs.current.get(firstHighlight)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [firstHighlight]);

  const llm = entries.filter((e) => e.criterion.source !== "COMPUTED");
  const withInfo = entries.filter((e) => !isEmptyEntry(e));
  const empty = entries.filter(isEmptyEntry);
  const llmInfo = withInfo.filter((e) => e.criterion.source !== "COMPUTED");
  const computed = withInfo.filter((e) => e.criterion.source === "COMPUTED");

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

  // propozițiile grupate pe teme, în ordinea în care apar
  const themes: { theme: string; sentences: ProfileSentenceView[] }[] = [];
  for (const p of profile) {
    const t = themes.find((x) => x.theme === p.theme);
    if (t) t.sentences.push(p);
    else themes.push({ theme: p.theme, sentences: [p] });
  }

  return (
    <div className="not-last:max-md:mb-3 md:space-y-8">
      <FoldSection
        title="Profil"
        phoneLead={themes.length > 0 ? <span className="line-clamp-2">{(themes.find((t) => t.theme === "teme") ?? themes[0]).sentences[0].text}</span> : undefined}
        lead={themes.length ? "Cum vorbește, despre ce și pentru cine, cu clipurile din care reiese" : "Apare după ce există dovezi în dosar"}
      >
        {themes.length > 0 && (
          <dl className="divide-y divide-line">
            {themes.map((t) => (
              <div key={t.theme} className="py-4 first:pt-0 md:grid md:grid-cols-[13rem_minmax(0,1fr)] md:gap-4">
                <dt className="text-sm font-medium text-ink">{PROFILE_THEME_LABEL[t.theme] ?? t.theme}</dt>
                <dd className="mt-1 space-y-4 md:mt-0">
                  {t.sentences.map((s, i) => (
                    <div key={i} className="gap-6 lg:flex lg:items-start lg:justify-between">
                      <p className="max-w-[65ch] text-sm leading-relaxed text-ink/80">{s.text}</p>
                      <CoverStrip ids={s.videos.map((v) => v.id)} max={4} className="mt-2 shrink-0 lg:mt-0" />
                    </div>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </FoldSection>

      <FoldSection
        title="Dosar"
        hint={<Hint text={CONFIDENCE_HINT} />}
        lead={`${llmInfo.length} din ${llm.length} criterii au dovezi în clipuri`}
        defaultOpen={!!firstHighlight}
      >
        <div className="flex items-baseline justify-between gap-4 text-xs text-muted">
          <span>Deschide un rând pentru dovezi</span>
          <span className="flex items-center gap-1.5 pr-9.5">
            încredere
            <span className="md:hidden">
              <Hint text={CONFIDENCE_HINT} />
            </span>
          </span>
        </div>
        <div className="divide-y divide-line">{llmInfo.map(section)}</div>
        {computed.length > 0 && (
          <>
            <h3 className="mt-6 text-sm font-medium text-muted">Calculate din metrici</h3>
            <div className="divide-y divide-line">{computed.map(section)}</div>
          </>
        )}
        {empty.length > 0 && (
          <p className="mt-3 border-t border-line pt-3 text-sm text-muted">Nu sunt informații despre: {empty.map((e) => criterionName(e.criterion).toLowerCase()).join(", ")}.</p>
        )}
      </FoldSection>
    </div>
  );
}
