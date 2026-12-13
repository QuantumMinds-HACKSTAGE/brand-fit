"use client";

import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useQuery, type CombinedError } from "urql";
import { CriteriaNamesDocument } from "@/gql/graphql";
import { EVIDENCE_TYPE, SEVERITY_LABEL, fmtDelta, fmtScore, scoreColor } from "@/lib/format";
import { scoreKey, useActivity } from "./activity/ActivityContext";

export function Card({ title, actions, children, className = "" }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`border-t border-line pt-5 ${className}`}>
      {(title || actions) && (
        <header className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-ink">{title}</h2>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

type Variant = "primary" | "secondary" | "danger" | "ghost";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-ink text-white hover:bg-ink/85 disabled:bg-line disabled:text-muted",
  secondary: "bg-wash text-ink hover:bg-line disabled:text-muted/60",
  danger: "bg-flag text-white hover:bg-flag/85 disabled:opacity-40",
  ghost: "text-muted hover:bg-wash hover:text-ink",
};

export function Button({ variant = "primary", loading, children, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 py-2 text-sm md:min-h-9 font-medium transition-colors disabled:cursor-not-allowed ${VARIANTS[variant]} ${className}`}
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
    <div role="status" className="flex items-center gap-2 px-4 py-10 text-sm text-muted md:px-6">
      <Spinner /> {label}
    </div>
  );
}

export function ErrorBox({ error }: { error?: CombinedError | Error | null }) {
  if (!error) return null;
  const msg = "graphQLErrors" in error && error.graphQLErrors.length ? error.graphQLErrors.map((e) => e.message).join("; ") : error.message;
  // fără roșu: roșul înseamnă un semnal despre un om, nu o eroare a site-ului
  return (
    <div role="alert" className="rounded-xl bg-wash px-4 py-3 text-sm text-ink [overflow-wrap:anywhere]">
      <span className="font-medium">Ceva nu a mers.</span> {msg}
    </div>
  );
}

// severitatea ține de alertă, nu de cât de sigur e semnalul: de aceea nu folosește roșu sau galben
const SEVERITY_CLASS: Record<string, string> = {
  MARE: "bg-ink text-white",
  MEDIE: "bg-line text-ink",
  INFORMATIV: "bg-wash text-muted",
};

export function SeverityBadge({ severity }: { severity: string }) {
  const label = SEVERITY_LABEL[severity] ?? severity;
  return (
    <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${SEVERITY_CLASS[severity] ?? "bg-wash text-muted"}`}>
      {severity === "INFORMATIV" ? label : `severitate ${label}`}
    </span>
  );
}

export function Pill({ children, tone = "slate" }: { children: ReactNode; tone?: "slate" | "rose" | "amber" | "emerald" | "sky" }) {
  const tones = {
    slate: "bg-wash text-muted",
    rose: "bg-flag-soft text-flag",
    amber: "bg-check-soft text-check",
    emerald: "bg-good/8 text-good",
    sky: "bg-cobalt/8 text-cobalt",
  };
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

/** Bară 0–1 cu culoarea scorului. */
export function ScoreBar({ value, color, className = "" }: { value: number; color?: string; className?: string }) {
  return (
    <div className={`h-1.5 w-full overflow-hidden rounded-full bg-line ${className}`}>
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
        <span className={`animate-pulse text-xs font-semibold ${delta < 0 ? "text-ink" : "text-good"}`}>{fmtDelta(delta)}</span>
      )}
    </span>
  );
}

/**
 * Link-uri scurte spre paginile clipurilor, în tab nou. `urls` (adresele TikTok) nu mai e folosit: pagina clipului
 * arată dovada la secunda ei și are și link-ul spre TikTok.
 */
export function VideoChips({ ids, max = 4 }: { ids: string[]; urls?: Map<string, string>; max?: number }) {
  // același clip poate fi dovadă de mai multe ori (mai multe elemente din același criteriu)
  const unique = [...new Set(ids)];
  if (!unique.length) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2.5 text-xs">
      {unique.slice(0, max).map((id, i) => (
        <a key={id} href={`/video/${id}`} target="_blank" rel="noreferrer" className="py-1.5 text-cobalt underline-offset-2 hover:underline md:py-0">
          clip {i + 1}
        </a>
      ))}
      {unique.length > max && <span className="text-muted">și încă {unique.length - max}</span>}
    </span>
  );
}

/** Sub 0.8 („doar în cadru”, „ambiguu”) o dovadă e „de verificat”: semnal pentru un om, nu afirmație (05, problems.md 22). */
export const isWeakEvidence = (type?: string | null) => !!type && (EVIDENCE_TYPE[type]?.certainty ?? 1) < 0.8;

export function EvidenceBadge({ type }: { type?: string | null }) {
  if (!type) return null;
  const t = EVIDENCE_TYPE[type];
  const weak = isWeakEvidence(type);
  return (
    <span className={`shrink-0 text-xs ${weak ? "text-check" : type === "RECLAMA_MARCATA" ? "text-cobalt" : "text-muted"}`} title={t && `${t.hint}. Certitudine ${t.certainty.toFixed(1)}.`}>
      {t?.label ?? type}
      {weak && ", de verificat"}
    </span>
  );
}

/**
 * Semn „?” cu explicația unui termen tehnic (λ, încredere, penalizare). Merge la hover, la atingere și din tastatură.
 * E un span cu rol de buton, fiindcă stă și în titluri, etichete sau butoane.
 */
export function Hint({ text }: { text: string }) {
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId();
  const width = 260;
  const show = () => {
    const r = ref.current!.getBoundingClientRect();
    const left = Math.max(12, Math.min(innerWidth - width - 12, r.left + r.width / 2 - width / 2));
    // jos, sub bara de navigare a telefonului, nu e loc: se deschide în sus
    setAt(r.bottom > innerHeight - 220 ? { left, bottom: innerHeight - r.top + 8 } : { left, top: r.bottom + 8 });
  };
  const open = !!at;
  useEffect(() => {
    if (!open) return;
    const close = () => setAt(null);
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close();
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    addEventListener("scroll", close, { passive: true, capture: true });
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
      removeEventListener("scroll", close, { capture: true });
    };
  }, [open]);
  return (
    <span
      ref={ref}
      role="button"
      tabIndex={0}
      aria-label="Explicație"
      aria-expanded={open}
      aria-describedby={open ? id : undefined}
      onPointerEnter={(e) => e.pointerType === "mouse" && show()}
      onPointerLeave={(e) => e.pointerType === "mouse" && setAt(null)}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        // cu mouse-ul e deja deschis din hover, iar clickul nu trebuie să-l închidă
        if (open && (e.nativeEvent as PointerEvent).pointerType !== "mouse") setAt(null);
        else show();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        e.stopPropagation();
        if (open) setAt(null);
        else show();
      }}
      className="relative inline-flex h-4.5 w-4.5 shrink-0 cursor-help items-center justify-center rounded-full bg-wash align-middle text-xs font-medium text-muted after:absolute after:-inset-3 hover:bg-line hover:text-ink"
    >
      ?
      {at && (
        <span
          id={id}
          role="tooltip"
          style={{ ...at, width }}
          className="pointer-events-none fixed z-50 rounded-xl border border-line bg-white px-3.5 py-2.5 text-left text-xs leading-relaxed font-normal tracking-normal whitespace-normal text-ink shadow-pop"
        >
          {text}
        </span>
      )}
    </span>
  );
}

/** Componentele potrivirii care nu sunt criterii din dosar (scoring.ts, PSEUDO_CRITERIA). */
const PSEUDO_CRITERIA: Record<string, string> = { public_tinta: "Public țintă", marime_cont: "Mărimea contului" };

/** Numele criteriilor după ID (criteriile sunt dinamice). */
export function useCriteriaNames() {
  const [{ data }] = useQuery({ query: CriteriaNamesDocument });
  return (id: string) => data?.criteria.find((c) => c.id === id)?.name ?? PSEUDO_CRITERIA[id] ?? id;
}
