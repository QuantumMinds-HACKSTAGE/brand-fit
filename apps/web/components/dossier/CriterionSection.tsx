"use client";

import { forwardRef, useState } from "react";
import { EVIDENCE_TYPE, fmtAgo, fmtDate, fmtPct } from "@/lib/format";
import { EvidenceBadge, ScoreBar } from "../ui";

export interface DossierEntryView {
  criterion: { id: string; name: string; question: string; type: string; isRisk: boolean; source: string };
  status: string;
  text: string;
  value?: unknown;
  confidence: number;
  updatedAt: string;
  evidence: { quote: string; item?: string | null; evidenceType?: string | null; video: { id: string; url: string; postedAt: string } }[];
}

/** În UI, autenticitatea se afișează ca „anomalii de engagement” (05). */
const DISPLAY_NAME: Record<string, string> = { autenticitate: "Anomalii de engagement" };

const UNIT_LABEL: Record<string, (v: number) => string> = {
  engagement_rate: (v) => `engagement rate ${fmtPct(v)}`,
  panta_log_views: (v) => `creștere ${fmtPct(v)} pe săptămână`,
  views_vs_anterior: (v) => `views ${v >= 0 ? "+" : ""}${fmtPct(v)} față de cele 10 clipuri dinainte`,
  clipuri_pe_saptamana: (v) => `${v.toFixed(1)} clipuri pe săptămână`,
  scor_anomalie: (v) => `scor de anomalie ${v.toFixed(2)}`,
};

const CONFIDENCE_HINT_LLM =
  "Încrederea combină dovezile (noisy-OR): reclamă marcată 1.0, mențiune explicită 0.8, doar în cadru 0.6, ambiguu 0.3, fiecare înjumătățită la 90 de zile vechime.";
const CONFIDENCE_HINT_COMPUTED = "La criteriile calculate, încrederea este min(1, clipuri folosite / 20).";

/** O secțiune a dosarului (05-dosar-influencer.md): textul randat, elementele cu numărul de clipuri, apoi dovezile. */
export const CriterionSection = forwardRef<HTMLElement, { entry: DossierEntryView; highlight?: boolean }>(function CriterionSection({ entry, highlight }, ref) {
  const [all, setAll] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const open = expanded || !!highlight;
  const [item, setItem] = useState<string | null>(null);
  const empty = entry.status === "FARA_INFORMATII" || entry.evidence.length === 0;
  const computed = entry.criterion.source === "COMPUTED";
  const items = ((entry.value as { items?: { name: string; count: number }[] } | null)?.items ?? []).filter((i) => i.count > 0);
  const scale = entry.criterion.type === "scale" ? (entry.value as { value?: number; unit?: string; percentile?: number } | null) : null;
  const filtered = item ? entry.evidence.filter((e) => e.item === item) : entry.evidence;
  const shown = all ? filtered : filtered.slice(0, computed ? 3 : 4);
  const clips = new Set(entry.evidence.map((e) => e.video.id)).size;
  const weak = entry.evidence.filter((e) => e.evidenceType && EVIDENCE_TYPE[e.evidenceType]?.certainty < 0.8).length;

  return (
    <section ref={ref} className={`transition ${highlight ? "rounded-xl bg-amber-50 ring-2 ring-amber-200" : ""}`}>
      <button
        type="button"
        onClick={() => setExpanded(!open)}
        aria-expanded={open}
        disabled={empty}
        title={entry.criterion.question}
        className="grid w-full grid-cols-[1rem_minmax(8rem,12rem)_1fr_7rem] items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-canvas disabled:cursor-default disabled:hover:bg-transparent"
      >
        <span className="text-xs text-muted">{empty ? "" : open ? "▾" : "▸"}</span>
        <span className={`truncate text-sm font-medium ${empty ? "text-slate-400" : "text-ink"}`}>
          {DISPLAY_NAME[entry.criterion.id] ?? entry.criterion.name}
          {highlight && <span className="ml-1.5 rounded-full bg-amber-200 px-1.5 text-[10px] text-amber-900">schimbat</span>}
        </span>
        <span className="flex min-w-0 items-center gap-1 overflow-hidden">
          {empty ? (
            <span className="text-xs text-slate-400">fără informații</span>
          ) : scale?.value != null ? (
            <span className="truncate text-xs text-ink/80">
              {UNIT_LABEL[scale.unit ?? ""]?.(scale.value) ?? `${scale.value} ${scale.unit ?? ""}`}
              {scale.percentile != null && <span className="text-muted">, percentila {Math.round(scale.percentile * 100)}</span>}
            </span>
          ) : items.length ? (
            items.slice(0, 4).map((i) => (
              <span key={i.name} className="shrink-0 rounded-full bg-canvas px-2 py-0.5 text-xs text-ink">
                {i.name} <span className="text-muted">{i.count}</span>
              </span>
            ))
          ) : (
            <span className="truncate text-xs text-muted">{clips} {clips === 1 ? "clip" : "clipuri"}</span>
          )}
          {items.length > 4 && <span className="text-xs text-muted">+{items.length - 4}</span>}
        </span>
        <span className="flex items-center gap-1.5" title={`Încredere ${entry.confidence.toFixed(2)}. ${computed ? CONFIDENCE_HINT_COMPUTED : CONFIDENCE_HINT_LLM}`}>
          {!empty && (
            <>
              <ScoreBar value={entry.confidence} color={weak ? "#f59e0b" : "#2e5bff"} />
              <span className="w-7 text-right text-[11px] tabular-nums text-muted">{Math.round(entry.confidence * 100)}</span>
            </>
          )}
        </span>
      </button>

      {open && !empty && (
      <div className="pb-3 pr-2 pl-9">
      <p className="text-[11px] text-muted">
        {clips} {clips === 1 ? "clip-dovadă" : "clipuri-dovadă"}
        {weak > 0 && <span className="text-amber-700">, {weak} de verificat</span>}, actualizat {fmtAgo(entry.updatedAt)}
        {computed && ", calculat din metrici"}
      </p>

      <p className="mt-1.5 text-sm leading-relaxed text-ink/80">{entry.text}</p>

      {!empty && items.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {items.map((i) => (
            <button
              key={i.name}
              type="button"
              onClick={() => setItem(item === i.name ? null : i.name)}
              className={`rounded-full px-2 py-0.5 text-xs ring-1 ring-inset transition ${
                item === i.name ? "bg-slate-900 text-white ring-slate-900" : "bg-slate-50 text-slate-700 ring-slate-200 hover:bg-slate-100"
              }`}
              title="Arată doar dovezile pentru acest element"
            >
              {i.name} <span className={item === i.name ? "text-slate-300" : "text-slate-400"}>· {i.count}</span>
            </button>
          ))}
        </div>
      )}

      {!empty && (
        <div className="mt-2">
          <ul className="divide-y divide-slate-100">
            {shown.map((ev, i) => {
              const weakEv = !!ev.evidenceType && (EVIDENCE_TYPE[ev.evidenceType]?.certainty ?? 1) < 0.8;
              return (
                <li key={`${ev.video.id}-${ev.item ?? ""}-${i}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 py-1 text-xs">
                  <a href={ev.video.url} target="_blank" rel="noreferrer" className="w-24 shrink-0 text-sky-700 hover:underline">
                    {fmtDate(ev.video.postedAt)} ↗
                  </a>
                  {ev.item && !item && <span className="shrink-0 font-medium text-slate-700">{ev.item}</span>}
                  <EvidenceBadge type={ev.evidenceType} />
                  <span className={`min-w-0 flex-1 ${weakEv ? "text-slate-500 italic" : "text-slate-600"}`}>{ev.quote}</span>
                </li>
              );
            })}
          </ul>
          {filtered.length > shown.length || all ? (
            <button onClick={() => setAll(!all)} className="mt-1 text-xs text-slate-500 hover:text-slate-900">
              {all ? "mai puține" : `toate cele ${filtered.length} dovezi`}
            </button>
          ) : null}
        </div>
      )}
      </div>
      )}
    </section>
  );
});
