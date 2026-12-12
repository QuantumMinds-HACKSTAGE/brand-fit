"use client";

// Piesele comune ale secțiunilor de detaliu: secțiunea pliabilă pe telefon, miniatura unui clip, rândul unei dovezi.

import { useId, useState, type ReactNode } from "react";
import { fmtTime } from "@/lib/flags";
import { fmtDate } from "@/lib/format";
import { mediaUrl } from "@/lib/media";
import { ArrowIcon, PlayIcon } from "../icons";
import { EvidenceBadge, isWeakEvidence } from "../ui";

/** Acordul numeralului: „1 clip”, „5 clipuri”, „20 de clipuri”. */
export const plural = (n: number, one: string, many: string) =>
  n === 1 ? `1 ${one}` : `${n} ${n > 0 && (n % 100 >= 20 || n % 100 === 0) ? "de " : ""}${many}`;
export const clipsCount = (n: number) => plural(n, "clip", "clipuri");

/**
 * Pe telefon, secțiunea e un rând închis, cu faptele principale la vedere, ca pagina să se parcurgă cu degetul mare.
 * Pe desktop e mereu deschisă. `lead` se vede în ambele cazuri.
 */
export function FoldSection({
  title,
  hint,
  lead,
  phoneLead = lead,
  actions,
  defaultOpen = false,
  children,
}: {
  title: string;
  hint?: ReactNode;
  lead?: ReactNode;
  /** faptele pentru rândul închis de pe telefon, când diferă de `lead` */
  phoneLead?: ReactNode;
  actions?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? defaultOpen;
  const id = useId();
  return (
    <section className="border-t border-line pt-3 not-last:max-md:mb-3 md:pt-6">
      <button type="button" onClick={() => setToggled(!open)} aria-expanded={open} aria-controls={id} className="flex min-h-11 w-full items-center gap-3 text-left md:hidden">
        <span className="min-w-0 flex-1">
          <span className="block text-lg font-semibold text-ink">{title}</span>
          {phoneLead && <span className="mt-0.5 block text-sm text-muted">{phoneLead}</span>}
        </span>
        <ArrowIcon className={`shrink-0 text-muted transition-transform ${open ? "-rotate-90" : "rotate-90"}`} />
      </button>
      <header className="hidden items-start justify-between gap-6 md:flex">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-ink">
            {title}
            {hint}
          </h2>
          {lead && <div className="mt-0.5 text-sm text-muted">{lead}</div>}
        </div>
        {actions}
      </header>
      <div id={id} className={`${open ? "" : "hidden"} pt-4 md:block`}>
        {children}
        {actions && <div className="mt-4 md:hidden">{actions}</div>}
      </div>
    </section>
  );
}

/** Coperta unui clip, cu un fond liniștit când lipsește. */
export function Cover({ videoId, className = "w-12" }: { videoId: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  const src = failed ? null : mediaUrl(`/media/cover/${videoId}`);
  return (
    <span className={`flex aspect-[3/4] shrink-0 items-center justify-center overflow-hidden rounded-md bg-wash text-muted/50 ${className}`}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover" />
      ) : (
        <PlayIcon width={16} height={16} />
      )}
    </span>
  );
}

/** Câteva coperți, fiecare spre pagina clipului, în tab nou. `still` = doar imagini, când rândul întreg e deja un buton. */
export function CoverStrip({ ids, max = 5, still = false, className = "" }: { ids: string[]; max?: number; still?: boolean; className?: string }) {
  const unique = [...new Set(ids)];
  if (!unique.length) return null;
  return (
    <span className={`flex items-center gap-1 ${className}`}>
      {unique.slice(0, max).map((id, i) =>
        still ? (
          <Cover key={id} videoId={id} className="w-9" />
        ) : (
          <a key={id} href={`/video/${id}`} target="_blank" rel="noreferrer" aria-label={`Clipul-sursă ${i + 1}`} className="rounded-md hover:opacity-80">
            <Cover videoId={id} className="w-11 md:w-9" />
          </a>
        ),
      )}
      {unique.length > max && <span className="pl-1 text-xs text-muted tabular-nums">+{unique.length - max}</span>}
    </span>
  );
}

/** API-ul pune sursa în fața citatului („transcript (sec. 29): „…””); aici o despărțim, ca textul să rămână curat. */
function splitQuote(raw: string): { text: string; where: string | null } {
  const t = /^transcript \(sec\. ([\d.]+)\): „([\s\S]*)”$/.exec(raw);
  if (t) return { text: t[2], where: `la ${fmtTime(+t[1])}` };
  const c = /^(descriere|sunet): „?([\s\S]*?)”?$/.exec(raw);
  if (c) return { text: c[2], where: c[1] === "descriere" ? "din descriere" : "sunetul clipului" };
  return { text: raw, where: null };
}

export interface EvidenceView {
  quote: string;
  item?: string | null;
  evidenceType?: string | null;
  video: { id: string; url: string; postedAt: string };
}

const LONG = 170;

/** O dovadă: coperta și data duc la pagina clipului, în tab nou; citatul lung se deschide pe loc. */
export function EvidenceRow({ ev }: { ev: EvidenceView }) {
  const [full, setFull] = useState(false);
  const { text, where } = splitQuote(ev.quote);
  const href = `/video/${ev.video.id}`;
  return (
    <li className="flex gap-3 py-3">
      <a href={href} target="_blank" rel="noreferrer" aria-label="Deschide clipul" className="self-start rounded-md hover:opacity-80">
        <Cover videoId={ev.video.id} className="w-14 md:w-12" />
      </a>
      <div className="min-w-0 flex-1 text-sm">
        <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted">
          <a href={href} target="_blank" rel="noreferrer" className="font-medium text-cobalt hover:underline">
            {fmtDate(ev.video.postedAt)}
          </a>
          {where && <span>{where}</span>}
          <EvidenceBadge type={ev.evidenceType} />
          <a href={ev.video.url} target="_blank" rel="noreferrer" className="ml-auto py-1.5 hover:text-ink hover:underline md:py-0">
            TikTok
          </a>
        </p>
        {ev.item && <p className="font-medium text-ink">{ev.item}</p>}
        <p className={`text-ink/80 [overflow-wrap:anywhere] ${full ? "" : "line-clamp-3"}`}>{text}</p>
        {text.length > LONG && (
          <button type="button" onClick={() => setFull(!full)} aria-expanded={full} className="-mb-2 min-h-11 text-xs font-medium text-cobalt hover:underline md:mb-0 md:min-h-0 md:py-1">
            {full ? "Restrânge" : "Tot citatul"}
          </button>
        )}
      </div>
    </li>
  );
}

/** Lista dovezilor: întâi cele confirmate, apoi cele de verificat; la început doar câteva. */
export function EvidenceList({ evidence, initial = 4 }: { evidence: EvidenceView[]; initial?: number }) {
  const [shown, setShown] = useState(initial);
  const sorted = [...evidence].sort((a, b) => Number(isWeakEvidence(a.evidenceType)) - Number(isWeakEvidence(b.evidenceType)));
  const left = sorted.length - shown;
  return (
    <>
      <ul className="grid divide-y divide-line md:grid-cols-2 md:gap-x-8 md:divide-y-0">
        {sorted.slice(0, shown).map((ev, i) => (
          <EvidenceRow key={`${ev.video.id}-${ev.item ?? ""}-${i}`} ev={ev} />
        ))}
      </ul>
      {left > 0 && (
        <button type="button" onClick={() => setShown(shown + 20)} className="min-h-11 text-sm font-medium text-cobalt hover:underline md:min-h-8">
          {left > 20 ? `Încă 20 din ${left} rămase` : `Arată și restul de ${left}`}
        </button>
      )}
    </>
  );
}
