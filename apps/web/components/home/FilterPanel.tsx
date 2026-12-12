"use client";

// Filtrele rar folosite, după un singur buton: meniu sub buton pe desktop, foaie de jos pe telefon.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CloseIcon } from "@/components/icons";

export interface Option {
  key: string;
  label: string;
  n?: number;
}

export function FilterPanel({ active, resultLabel, onReset, children }: { active: number; resultLabel: string; onReset: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    panel.current?.focus({ preventScroll: true });
    const down = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    // sub foaia de pe telefon pagina nu trebuie să se miște
    if (matchMedia("(max-width: 767px)").matches) document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <div ref={root} className="relative shrink-0">
      <button
        ref={button}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={`h-11 rounded-full px-4 text-sm font-medium md:h-10 ${active ? "bg-ink text-white" : "bg-wash text-ink hover:bg-line"}`}
      >
        Filtre{active > 0 && <span className="tabular-nums"> ({active})</span>}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-50 bg-ink/40 md:hidden" onClick={() => setOpen(false)} aria-hidden />
          <div
            ref={panel}
            role="dialog"
            aria-label="Filtre"
            tabIndex={-1}
            className="fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] outline-none md:absolute md:inset-x-auto md:top-12 md:right-0 md:bottom-auto md:max-h-[70vh] md:w-80 md:rounded-2xl md:border md:border-line md:pb-0 md:shadow-pop"
          >
            <div className="flex items-center justify-between border-b border-line py-1 pr-2 pl-4 md:hidden">
              <span className="text-base font-semibold text-ink">Filtre</span>
              <button onClick={() => setOpen(false)} aria-label="Închide filtrele" className="flex h-11 w-11 items-center justify-center">
                <CloseIcon />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4">{children}</div>
            <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3">
              <button onClick={onReset} disabled={!active} className="h-11 text-sm font-medium whitespace-nowrap text-muted hover:text-ink disabled:invisible md:h-9">
                Renunță la filtre
              </button>
              <button onClick={() => setOpen(false)} className="h-11 rounded-full bg-ink px-5 text-sm font-medium whitespace-nowrap text-white tabular-nums hover:bg-ink/85 md:h-9">
                {resultLabel}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** O alegere din câteva, ca listă cu numărul de conturi la fiecare. */
export function Choice({ label, value, options, onChange }: { label: string; value: string; options: Option[]; onChange: (key: string) => void }) {
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-semibold text-ink">{label}</legend>
      {options.map((o) => (
        <label key={o.key} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-ink md:min-h-8">
          <input type="radio" name={label} checked={value === o.key} onChange={() => onChange(o.key)} className="h-4.5 w-4.5 accent-ink" />
          <span className="flex-1">{o.label}</span>
          {o.n != null && <span className="text-muted tabular-nums">{o.n}</span>}
        </label>
      ))}
    </fieldset>
  );
}
