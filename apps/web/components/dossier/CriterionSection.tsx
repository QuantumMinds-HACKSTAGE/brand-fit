"use client";

import { forwardRef, useState } from "react";
import { fmtAgo, fmtPct } from "@/lib/format";
import { ArrowIcon } from "../icons";
import { isWeakEvidence } from "../ui";
import { EvidenceList, clipsCount, type EvidenceView } from "./parts";

export interface DossierEntryView {
  criterion: { id: string; name: string; question: string; type: string; isRisk: boolean; source: string };
  status: string;
  text: string;
  value?: unknown;
  confidence: number;
  updatedAt: string;
  evidence: EvidenceView[];
}

/** În UI, autenticitatea se afișează ca „anomalii de engagement” (05). */
const DISPLAY_NAME: Record<string, string> = { autenticitate: "Anomalii de engagement" };
export const criterionName = (c: { id: string; name: string }) => DISPLAY_NAME[c.id] ?? c.name;
export const isEmptyEntry = (e: DossierEntryView) => e.status === "FARA_INFORMATII" || e.evidence.length === 0;

const UNIT_LABEL: Record<string, (v: number) => string> = {
  engagement_rate: (v) => `${fmtPct(v)} engagement`,
  panta_log_views: (v) => `creștere ${fmtPct(v)} pe săptămână`,
  views_vs_anterior: (v) => `vizualizări ${v >= 0 ? "+" : "−"}${fmtPct(Math.abs(v))} față de cele 10 clipuri dinainte`,
  clipuri_pe_saptamana: (v) => `${v.toFixed(1)} clipuri pe săptămână`,
  scor_anomalie: (v) => `scor de anomalie ${v.toFixed(2)}`,
};

/** O secțiune a dosarului (05-dosar-influencer.md): pe scurt în rândul închis, apoi textul randat, filtrele pe elemente și dovezile. */
export const CriterionSection = forwardRef<HTMLElement, { entry: DossierEntryView; highlight?: boolean }>(function CriterionSection({ entry, highlight }, ref) {
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? !!highlight;
  const [item, setItem] = useState<string | null>(null);
  const items = ((entry.value as { items?: { name: string; count: number }[] } | null)?.items ?? []).filter((i) => i.count > 0);
  const scale = entry.criterion.type === "scale" ? (entry.value as { value?: number; unit?: string; percentile?: number } | null) : null;
  const filtered = item ? entry.evidence.filter((e) => e.item === item) : entry.evidence;
  const clips = new Set(entry.evidence.map((e) => e.video.id)).size;
  const weak = entry.evidence.filter((e) => isWeakEvidence(e.evidenceType)).length;
  const pct = Math.round(entry.confidence * 100);

  return (
    <section ref={ref} className={highlight ? "-mx-3 rounded-xl bg-check-soft px-3" : ""}>
      <button
        type="button"
        onClick={() => setToggled(!open)}
        aria-expanded={open}
        className="group flex min-h-14 w-full items-center gap-4 py-3 text-left"
      >
        <span className="min-w-0 flex-1 md:grid md:grid-cols-[13rem_minmax(0,1fr)] md:gap-4">
          <span className="block text-sm font-medium text-ink group-hover:text-cobalt">
            {criterionName(entry.criterion)}
            {highlight && <span className="ml-2 font-normal text-check">schimbat</span>}
          </span>
          <span className={`block text-sm text-ink/80 ${open ? "max-md:hidden md:invisible" : "line-clamp-2"}`}>
            {scale?.value != null ? (
              <>
                {UNIT_LABEL[scale.unit ?? ""]?.(scale.value) ?? `${scale.value} ${scale.unit ?? ""}`}
                {scale.percentile != null && <span className="text-muted">{scale.percentile >= 0.995 ? ", cea mai mare valoare dintre conturi" : `, peste ${Math.round(scale.percentile * 100)}% dintre conturi`}</span>}
              </>
            ) : items.length ? (
              <>
                {items.slice(0, 4).map((i, n) => (
                  <span key={i.name}>
                    {n > 0 && ", "}
                    {i.name} <span className="text-muted tabular-nums">({i.count})</span>
                  </span>
                ))}
                {items.length > 4 && <span className="text-muted"> și încă {items.length - 4}</span>}
              </>
            ) : (
              entry.text
            )}
          </span>
        </span>
        <span className="shrink-0 text-sm text-muted tabular-nums">{pct}%</span>
        <ArrowIcon className={`shrink-0 text-muted transition-transform ${open ? "-rotate-90" : "rotate-90"}`} />
      </button>

      {open && (
        <div className="pb-5">
          <p className="max-w-[75ch] text-sm leading-relaxed text-ink">{entry.text}</p>
          <p className="mt-1 text-xs text-muted">
            {clips === 1 ? "1 clip-dovadă" : clipsCount(clips).replace(/clipuri$/, "clipuri-dovadă")}
            {weak > 0 && <span className="text-check">, {weak === 1 ? "o dovadă de verificat" : `${weak} dovezi de verificat`}</span>}, încredere {pct}%, actualizat {fmtAgo(entry.updatedAt)}
            {entry.criterion.source === "COMPUTED" && ", calculat din metrici"}
          </p>

          {items.length > 1 && (
            <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0" aria-label="Arată doar dovezile unui element">
              {items.map((i) => (
                <button
                  key={i.name}
                  type="button"
                  aria-pressed={item === i.name}
                  onClick={() => setItem(item === i.name ? null : i.name)}
                  className={`min-h-11 shrink-0 rounded-full px-3.5 text-sm md:min-h-8 md:px-3 md:text-xs ${item === i.name ? "bg-ink text-white" : "bg-wash text-ink hover:bg-line"}`}
                >
                  {i.name} <span className="tabular-nums opacity-60">{i.count}</span>
                </button>
              ))}
            </div>
          )}

          <EvidenceList key={item ?? ""} evidence={filtered} initial={4} />
        </div>
      )}
    </section>
  );
});
