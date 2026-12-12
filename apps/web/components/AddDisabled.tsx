"use client";

// „Adaugă influencer” e oprit temporar: butonul deschide o fereastră care spune asta, în loc de formular.
// <dialog> cu showModal: focusul rămâne în fereastră, Escape o închide, restul paginii e stins.

import { useRef, type ReactNode } from "react";
import { CloseIcon } from "./icons";

export const ADD_DISABLED_TITLE = "Adăugarea de influenceri e oprită temporar";
export const ADD_DISABLED_TEXT =
  "Momentan nu se pot adăuga conturi noi. Analiza unui cont nou (descărcarea clipurilor, transcrierea și verificarea de fond) e suspendată pe durata demonstrației. Conturile deja urmărite rămân disponibile.";

export function AddInfluencerButton({ className, label, children }: { className?: string; label?: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" aria-label={label} aria-haspopup="dialog" onClick={() => dialog.current?.showModal()} className={className}>
        {children}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="add-disabled-title"
        // click pe fundal închide fereastra
        onClick={(e) => e.target === e.currentTarget && dialog.current?.close()}
        className="m-auto w-[min(92vw,440px)] rounded-2xl p-0 text-ink shadow-pop backdrop:bg-ink/40"
      >
        <div className="relative p-6">
          <button type="button" onClick={() => dialog.current?.close()} aria-label="Închide" className="absolute top-3 right-3 flex h-10 w-10 items-center justify-center rounded-full text-muted hover:bg-wash hover:text-ink">
            <CloseIcon width={20} height={20} />
          </button>
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-flag-soft text-flag" aria-hidden>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7.5v5.5M12 16.5h.01" />
            </svg>
          </span>
          <h2 id="add-disabled-title" className="mt-4 pr-8 text-lg font-semibold">
            {ADD_DISABLED_TITLE}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">{ADD_DISABLED_TEXT}</p>
          <div className="mt-6 flex justify-end">
            <button type="button" autoFocus onClick={() => dialog.current?.close()} className="min-h-11 rounded-full bg-ink px-5 text-sm font-medium text-white hover:bg-ink/85">
              Am înțeles
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
