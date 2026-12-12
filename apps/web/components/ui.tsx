"use client";

import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useQuery, type CombinedError } from "urql";
import { CriteriaNamesDocument } from "@/gql/graphql";
import { EVIDENCE_TYPE, SEVERITY_LABEL, fmtDelta, fmtScore, scoreColor } from "@/lib/format";
import { scoreKey, useActivity } from "./activity/ActivityContext";

export function Card({ title, actions, children, className = "" }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-line bg-white ${className}`}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 px-5 pt-4 pb-1">
          <h2 className="text-[17px] font-semibold tracking-tight text-ink">{title}</h2>
          {actions}
        </header>
      )}
      <div className="px-5 pt-2 pb-5">{children}</div>
    </section>
  );
}

type Variant = "primary" | "secondary" | "danger" | "ghost";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-brand text-white shadow-sm shadow-[#6a5cff]/30 hover:brightness-110 disabled:bg-none disabled:bg-slate-300 disabled:shadow-none",
  secondary: "border border-line bg-white text-ink hover:border-slate-300 hover:bg-canvas disabled:text-slate-400",
  danger: "bg-rose-600 text-white hover:bg-rose-500 disabled:bg-rose-300",
  ghost: "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
};

export function Button({ variant = "primary", loading, children, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-full px-3.5 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed ${VARIANTS[variant]} ${className}`}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

export function Spinner({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return <span className={`inline-block animate-spin rounded-full border-2 border-current border-r-transparent ${className}`} aria-hidden />;
}

export function Loading({ label = "Se încarcă…" }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 p-6 text-sm text-slate-500">
      <Spinner /> {label}
    </div>
  );
}

export function ErrorBox({ error }: { error?: CombinedError | Error | null }) {
  if (!error) return null;
  const msg = "graphQLErrors" in error && error.graphQLErrors.length ? error.graphQLErrors.map((e) => e.message).join("; ") : error.message;
  return <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{msg}</div>;
}

const SEVERITY_CLASS: Record<string, string> = {
  MARE: "bg-rose-100 text-rose-800 ring-rose-200",
  MEDIE: "bg-amber-100 text-amber-800 ring-amber-200",
  INFORMATIV: "bg-sky-100 text-sky-800 ring-sky-200",
};

export function SeverityBadge({ severity }: { severity: string }) {
  return (
    <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ring-1 ring-inset ${SEVERITY_CLASS[severity] ?? "bg-slate-100 text-slate-700 ring-slate-200"}`}>
      {SEVERITY_LABEL[severity] ?? severity}
    </span>
  );
}

export function Pill({ children, tone = "slate" }: { children: ReactNode; tone?: "slate" | "rose" | "amber" | "emerald" | "sky" }) {
  const tones = {
    slate: "bg-slate-100 text-slate-700",
    rose: "bg-rose-100 text-rose-800",
    amber: "bg-amber-100 text-amber-800",
    emerald: "bg-emerald-100 text-emerald-800",
    sky: "bg-sky-100 text-sky-800",
  };
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

/** Bară 0–1 cu culoarea scorului. */
export function ScoreBar({ value, color, className = "" }: { value: number; color?: string; className?: string }) {
  return (
    <div className={`h-1.5 w-full overflow-hidden rounded-full bg-slate-100 ${className}`}>
      <div className="h-full rounded-full transition-all duration-700" style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, background: color ?? scoreColor(value) }} />
    </div>
  );
}

/**
 * Scorul unui influencer pentru o campanie. Dacă monitorizarea tocmai l-a schimbat (eveniment ScoreChange),
 * animează de la valoarea veche la cea nouă și arată diferența câteva secunde.
 */
export function LiveScore({ campaignId, influencerId, score, className = "" }: { campaignId: string; influencerId: string; score: number; className?: string }) {
  const { scoreChanges } = useActivity();
  const change = scoreChanges[scoreKey(campaignId, influencerId)];
  const [shown, setShown] = useState(score);
  const [delta, setDelta] = useState<number | null>(null);
  const lastAt = useRef<number | null>(null);
  const animating = useRef(false);

  useEffect(() => {
    if (!animating.current) setShown(score);
  }, [score]);

  useEffect(() => {
    if (!change || change.at === lastAt.current || Date.now() - change.at > 15_000) return;
    lastAt.current = change.at;
    animating.current = true;
    const start = performance.now();
    const { before: from, after: to } = change;
    setDelta(to - from);
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / 1200);
      setShown(from + (to - from) * (1 - (1 - k) ** 3));
      if (k < 1) raf = requestAnimationFrame(step);
      else animating.current = false;
    };
    raf = requestAnimationFrame(step);
    const hide = setTimeout(() => setDelta(null), 8000);
    return () => {
      cancelAnimationFrame(raf);
      animating.current = false;
      clearTimeout(hide);
    };
  }, [change]);

  return (
    <span className={`inline-flex items-baseline gap-1 tabular-nums ${className}`}>
      <span>{fmtScore(shown)}</span>
      {delta !== null && Math.abs(delta) >= 0.005 && (
        <span className={`animate-pulse text-xs font-semibold ${delta < 0 ? "text-rose-600" : "text-emerald-600"}`}>{fmtDelta(delta)}</span>
      )}
    </span>
  );
}

/** Link-uri spre clipuri; pentru ID-urile fără URL cunoscut afișează doar ID-ul. */
export function VideoChips({ ids, urls, max = 4 }: { ids: string[]; urls?: Map<string, string>; max?: number }) {
  // același clip poate fi dovadă de mai multe ori (mai multe elemente din același criteriu)
  const unique = [...new Set(ids)];
  if (!unique.length) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {unique.slice(0, max).map((id, i) => {
        const url = urls?.get(id);
        return url ? (
          <a key={id} href={url} target="_blank" rel="noreferrer" className="rounded bg-sky-50 px-1.5 py-0.5 text-[11px] text-sky-700 ring-1 ring-inset ring-sky-200 hover:bg-sky-100">
            clip {i + 1} ↗
          </a>
        ) : (
          <span key={id} title={`clip ${id}`} className="rounded bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-500 ring-1 ring-inset ring-slate-200">
            clip {id.slice(-4)}
          </span>
        );
      })}
      {unique.length > max && <span className="text-[11px] text-slate-400">+{unique.length - max}</span>}
    </span>
  );
}

/**
 * Tipul unei dovezi, cu certitudinea lui. Sub 0.8 („doar în cadru”, „ambiguu”) dovada e marcată „de verificat”:
 * se afișează ca semnal pentru un om, nu ca afirmație (05, problems.md 22).
 */
export function EvidenceBadge({ type }: { type?: string | null }) {
  if (!type) return null;
  const t = EVIDENCE_TYPE[type];
  if (!t) return <Pill>{type}</Pill>;
  const weak = t.certainty < 0.8;
  return (
    <span className="inline-flex shrink-0 items-center gap-1" title={`${t.hint}. Certitudine ${t.certainty.toFixed(1)}.`}>
      <span
        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset ${
          type === "RECLAMA_MARCATA" ? "bg-violet-50 text-violet-800 ring-violet-200" : weak ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-slate-50 text-slate-600 ring-slate-200"
        }`}
      >
        {t.label}
      </span>
      {weak && <span className="text-[10px] font-semibold text-amber-700">de verificat</span>}
    </span>
  );
}

/** Semn „?” cu explicație la hover, pentru termeni tehnici (λ, încredere, penalizare). */
export function Hint({ text }: { text: string }) {
  return (
    <span title={text} className="inline-flex h-3.5 w-3.5 shrink-0 cursor-help items-center justify-center rounded-full bg-slate-200 text-[9px] font-bold text-slate-600">
      ?
    </span>
  );
}

/** Numele criteriilor după ID (criteriile sunt dinamice). */
export function useCriteriaNames() {
  const [{ data }] = useQuery({ query: CriteriaNamesDocument });
  return (id: string) => data?.criteria.find((c) => c.id === id)?.name ?? id;
}
