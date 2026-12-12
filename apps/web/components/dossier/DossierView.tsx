"use client";

import { useEffect, useRef } from "react";
import { PROFILE_THEME_LABEL } from "@/lib/format";
import { VideoChips } from "../ui";
import { CriterionSection, type DossierEntryView } from "./CriterionSection";

export interface ProfileSentenceView {
  theme: string;
  text: string;
  videos: { id: string; url: string }[];
}

/**
 * Dosarul (05): descrierea profilului, propoziție cu propoziție, cu clipurile-sursă; apoi câte o secțiune per criteriu,
 * în ordinea din config, cu criteriile calculate la final. Dosarul nu conține risc: riscul ține de o campanie.
 */
export function DossierView({ profile, entries, highlight }: { profile: ProfileSentenceView[]; entries: DossierEntryView[]; highlight?: Set<string> }) {
  const refs = useRef(new Map<string, HTMLElement>());
  const firstHighlight = entries.find((e) => highlight?.has(e.criterion.id))?.criterion.id;

  useEffect(() => {
    if (firstHighlight) refs.current.get(firstHighlight)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [firstHighlight]);

  const llm = entries.filter((e) => e.criterion.source !== "COMPUTED");
  const computed = entries.filter((e) => e.criterion.source === "COMPUTED");
  const withInfo = llm.filter((e) => e.status !== "FARA_INFORMATII").length;
  const urls = new Map(profile.flatMap((s) => s.videos.map((v) => [v.id, v.url] as const)));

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
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Profil</h2>
          <span className="text-xs text-slate-400">
            {withInfo} din {llm.length} criterii din clipuri au dovezi · fiecare propoziție duce la clipurile din care vine
          </span>
        </div>
        {profile.length ? (
          <dl className="space-y-2">
            {profile.map((s, i) => (
              <div key={i} className="grid grid-cols-[8.5rem_1fr] gap-3">
                <dt className="pt-0.5 text-xs font-medium text-slate-500">{i === 0 || profile[i - 1].theme !== s.theme ? PROFILE_THEME_LABEL[s.theme] ?? s.theme : ""}</dt>
                <dd className="text-[15px] leading-relaxed text-slate-800">
                  {s.text}{" "}
                  <VideoChips ids={s.videos.map((v) => v.id)} urls={urls} max={4} />
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm italic text-slate-400">Profilul se scrie după ce există dovezi în dosar.</p>
        )}
      </div>

      <h2 className="pt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Criterii din clipuri</h2>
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
