"use client";

// Fereastră peste pagină: pe telefon ocupă tot ecranul, pe desktop stă în mijloc. <dialog> ține singur focusul și Escape.

import { useEffect, useRef, type ReactNode } from "react";
import { CloseIcon } from "@/components/icons";

export function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
    document.body.style.overflow = open ? "hidden" : "";
    return () => void (document.body.style.overflow = "");
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="m-0 h-dvh max-h-none w-screen max-w-none flex-col bg-white text-ink backdrop:bg-ink/40 open:flex md:m-auto md:h-auto md:max-h-[88vh] md:max-w-3xl md:rounded-2xl"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-line py-1.5 pr-2 pl-4 md:pr-3 md:pl-6">
        <h2 className="text-lg font-semibold">{title}</h2>
        <button onClick={onClose} aria-label="Închide" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-wash">
          <CloseIcon />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] md:px-6">{children}</div>
    </dialog>
  );
}
