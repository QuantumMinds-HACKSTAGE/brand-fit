"use client";

import { useEffect, useRef, useState } from "react";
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

  // propozițiile grupate pe teme, în ordinea în care apar
  const themes: { theme: string; sentences: ProfileSentenceView[] }[] = [];
  for (const p of profile) {
    const t = themes.find((x) => x.theme === p.theme);
    if (t) t.sentences.push(p);
    else themes.push({ theme: p.theme, sentences: [p] });
  }

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-line bg-white p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[17px] font-semibold tracking-tight text-ink">Profil</h2>
          <span className="text-xs text-muted">din clipuri; click pe o temă pentru detalii și surse</span>
        </div>
        {themes.length ? (
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {themes.map((t) => (
              <ThemeTile key={t.theme} theme={t.theme} sentences={t.sentences} urls={urls} />
            ))}
          </div>
        ) : (
          <p className="mt-2 text-sm text-muted">Profilul apare după ce există dovezi în dosar.</p>
        )}
      </section>

      <section className="rounded-2xl border border-line bg-white p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[17px] font-semibold tracking-tight text-ink">Dosar</h2>
          <span className="text-xs text-muted">
            {withInfo} din {llm.length} criterii au dovezi; bara arată încrederea
          </span>
        </div>
        <div className="mt-2 divide-y divide-line">{llm.map(section)}</div>
        {computed.length > 0 && (
          <>
            <h3 className="mt-4 mb-1 text-sm font-medium text-muted">Calculate din metrici</h3>
            <div className="divide-y divide-line">{computed.map(section)}</div>
          </>
        )}
      </section>
    </div>
  );
}

const THEME_STYLE: Record<string, { bg: string; fg: string; mark: string }> = {
  vorbire: { bg: "#eef2ff", fg: "#3730a3", mark: "„”" },
  teme: { bg: "#ecfeff", fg: "#155e75", mark: "#" },
  formate: { bg: "#fdf4ff", fg: "#86198f", mark: "▶" },
  campanii: { bg: "#fff7ed", fg: "#9a3412", mark: "★" },
  audienta: { bg: "#f0fdf4", fg: "#166534", mark: "◎" },
  muzica_limba: { bg: "#fefce8", fg: "#854d0e", mark: "♪" },
};

function ThemeTile({ theme, sentences, urls }: { theme: string; sentences: ProfileSentenceView[]; urls: Map<string, string> }) {
  const [open, setOpen] = useState(false);
  const st = THEME_STYLE[theme] ?? { bg: "#f3f5fa", fg: "#151a30", mark: "•" };
  return (
    <div className={`rounded-xl p-3 ${open ? "sm:col-span-2 lg:col-span-3" : ""}`} style={{ background: st.bg, color: st.fg }}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="block w-full text-left">
        <span className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/70 text-xs font-bold">{st.mark}</span>
          <span className="font-display text-sm font-semibold">{PROFILE_THEME_LABEL[theme] ?? theme}</span>
          {sentences.length > 1 && <span className="ml-auto text-[11px] opacity-70">{sentences.length}</span>}
        </span>
        {!open && <span className="mt-1.5 line-clamp-2 block text-[13px] leading-snug text-ink/80">{sentences[0].text}</span>}
      </button>
      {open && (
        <ul className="mt-2 space-y-1.5">
          {sentences.map((s, i) => (
            <li key={i} className="text-sm leading-relaxed text-ink">
              {s.text} <VideoChips ids={s.videos.map((v) => v.id)} urls={urls} max={4} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
