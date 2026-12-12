"use client";

// Fereastra cu graful mare, peste pagină. Pe telefon e o foaie pe tot ecranul, cu dovezile într-o foaie de jos.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "@/components/icons";
import { LINK_STYLE, UNMONITORED_COLOR } from "@/lib/flags";
import { Evidence, LinkList, hiddenNote } from "./Evidence";
import { GraphCanvas, type Selection } from "./GraphCanvas";
import { LineKey } from "./NodeMark";
import { KINDS, linkKey, summary, type Kind, type Network } from "./model";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), summary, [tabindex="0"]';

function usePhone() {
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && matchMedia("(max-width: 767px)").matches);
  useEffect(() => {
    const m = matchMedia("(max-width: 767px)");
    const on = () => setPhone(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return phone;
}

export function NetworkModal({ net, campaignId, initial, onClose }: { net: Network; campaignId: string | null; initial: Selection | null; onClose: () => void }) {
  const phone = usePhone();
  const dialog = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<Selection | null>(initial);
  const [view, setView] = useState<"graph" | "list">("graph");
  // sunetul comun nu e o interacțiune, deci pornește ascuns, dacă există altceva de arătat
  const [kinds, setKinds] = useState<Set<Kind>>(() => {
    const start = net.contacts.find((c) => initial?.type === "node" && c.node.id === initial.id)?.link.kind;
    return new Set<Kind>(net.counts.COLLABORATION + net.counts.MENTION && start !== "SOUND" ? ["COLLABORATION", "MENTION"] : KINDS);
  });
  const [onlyMonitored, setOnlyMonitored] = useState(false);

  const contacts = useMemo(() => net.contacts.filter((c) => kinds.has(c.link.kind) && (!onlyMonitored || c.node.monitored)), [net, kinds, onlyMonitored]);
  const among = useMemo(() => {
    const ids = new Set(contacts.map((c) => c.node.id));
    return net.among.filter((l) => kinds.has(l.kind) && ids.has(l.source) && ids.has(l.target));
  }, [net, contacts, kinds]);

  // un filtru poate ascunde chiar ce era ales
  const visible = selected && (selected.type === "node" ? contacts.some((c) => c.node.id === selected.id) : net.among.some((l) => linkKey(l) === selected.key));
  const sel = visible ? selected : null;

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    dialog.current?.focus({ preventScroll: true });
    return () => {
      root.style.overflow = overflow;
      before?.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);

  // focusul se rotește în fereastră
  const trap = (e: KeyboardEvent) => {
    if (e.key !== "Tab") return;
    const all = [...dialog.current!.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
    if (!all.length) return;
    const first = all[0];
    const last = all.at(-1)!;
    const now = document.activeElement;
    if (e.shiftKey ? now === first || now === dialog.current : now === last) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    }
  };

  const toggle = (k: Kind) =>
    setKinds((s) => {
      const n = new Set(s);
      if (!n.delete(k)) n.add(k);
      return n;
    });
  const clear = () => {
    setSelected(null);
    // butonul de închidere dispare odată cu panoul
    requestAnimationFrame(() => document.activeElement === document.body && dialog.current?.focus({ preventScroll: true }));
  };

  const empty = (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center text-sm text-muted">
      <p>Nicio legătură pentru filtrele alese.</p>
      <button type="button" onClick={() => { setKinds(new Set(KINDS)); setOnlyMonitored(false); }} className="min-h-11 font-medium text-cobalt hover:underline">
        Arată toate legăturile
      </button>
    </div>
  );

  const filters = (
    <div className="flex items-center gap-2 overflow-x-auto px-4 pb-3 [scrollbar-width:none] md:flex-wrap md:overflow-visible md:px-6">
      {KINDS.filter((k) => net.counts[k] > 0).map((k) => (
        <button
          key={k}
          type="button"
          aria-pressed={kinds.has(k)}
          onClick={() => toggle(k)}
          className={`flex h-11 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm whitespace-nowrap md:h-9 ${kinds.has(k) ? "border-ink text-ink" : "border-line text-muted hover:text-ink"}`}
        >
          <span className={kinds.has(k) ? "" : "opacity-40"}>
            <LineKey kind={k} />
          </span>
          {LABEL[k]} <span className="text-muted tabular-nums">{net.counts[k]}</span>
        </button>
      ))}
      <label className="flex h-11 shrink-0 cursor-pointer items-center gap-2 pr-4 pl-2 text-sm whitespace-nowrap text-ink md:h-9">
        <input type="checkbox" checked={onlyMonitored} onChange={(e) => setOnlyMonitored(e.target.checked)} className="h-4.5 w-4.5 accent-cobalt" />
        Doar conturi urmărite de noi
      </label>
    </div>
  );

  const evidence = sel && <Evidence net={net} selection={sel} campaignId={campaignId} onSelect={setSelected} onBack={clear} backLabel={phone ? "Închide dovezile" : "Înapoi la listă"} />;
  const penalizing = [...net.contacts.map((c) => c.link), ...net.among].some((l) => l.penalizing);
  const legend = (
    <ul className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-muted">
      <li className="flex items-center gap-2">
        <span className="h-3.5 w-3.5 rounded-full" style={{ background: UNMONITORED_COLOR }} /> cont neurmărit, neanalizat
      </li>
      <li>poză mai mare = mai mulți urmăritori</li>
      <li>linie mai groasă = legătură mai recentă</li>
      {penalizing && (
        <li className="flex items-center gap-2">
          <LineKey penalizing /> scade scorul campaniei
        </li>
      )}
    </ul>
  );

  return createPortal(
    <div className="fixed inset-0 z-[60] flex md:items-center md:justify-center md:p-6">
      {/* tenta peste restul paginii; click pe ea închide */}
      <div className="absolute inset-0 bg-[#1b2554]/55" onClick={onClose} aria-hidden />
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="network-title"
        tabIndex={-1}
        onKeyDown={trap}
        className="relative flex h-dvh w-full flex-col overflow-hidden bg-white outline-none md:h-[min(900px,calc(100dvh-3rem))] md:max-w-[1360px] md:rounded-2xl"
      >
        <header className="flex items-start gap-3 px-4 pt-3 pb-2 md:px-6 md:pt-5 md:pb-3">
          <div className="min-w-0 flex-1 pt-1.5 md:pt-0">
            <h2 id="network-title" className="truncate text-lg font-semibold text-ink md:text-2xl">
              Legăturile lui @{net.center.handle}
            </h2>
            <p className="mt-0.5 text-sm text-muted">{summary(net)}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Închide" className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink hover:bg-wash">
            <CloseIcon />
          </button>
        </header>
        {filters}

        {phone ? (
          <>
            <div className="mx-4 mb-2 grid grid-cols-2 rounded-full bg-wash p-1" role="group" aria-label="Mod de afișare">
              {(["graph", "list"] as const).map((v) => (
                <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`h-11 rounded-full text-sm font-medium ${view === v ? "bg-white text-ink" : "text-muted"}`}>
                  {v === "graph" ? "Graf" : "Listă"}
                </button>
              ))}
            </div>
            <div className="relative min-h-0 flex-1">
              {!contacts.length ? (
                empty
              ) : view === "graph" ? (
                <GraphCanvas net={net} contacts={contacts} among={among} selected={sel} onSelect={setSelected} sheet />
              ) : (
                <div className="h-full overflow-y-auto overscroll-contain px-4 pt-2 pb-8">
                  <LinkList net={net} contacts={contacts} onSelect={setSelected} />
                </div>
              )}
            </div>
            {view === "graph" && (
              <details className="border-t border-line px-4 pb-[env(safe-area-inset-bottom)]">
                <summary className="flex h-11 cursor-pointer items-center text-sm text-muted">Legendă</summary>
                <div className="pb-3">
                  {legend}
                  {net.hidden > 0 && !onlyMonitored && <p className="mt-2 text-xs text-muted">{hiddenNote(net.hidden)}</p>}
                </div>
              </details>
            )}
            {evidence && (
              <section aria-label="Dovezile legăturii" className="absolute inset-x-0 bottom-0 max-h-[58%] overflow-y-auto overscroll-contain rounded-t-2xl border-t border-line bg-white px-4 pt-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] shadow-pop">
                {evidence}
              </section>
            )}
          </>
        ) : (
          <div className="flex min-h-0 flex-1 border-t border-line">
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="min-h-0 flex-1">{contacts.length ? <GraphCanvas net={net} contacts={contacts} among={among} selected={sel} onSelect={setSelected} sheet={false} /> : empty}</div>
              <div className="px-6 py-3">{legend}</div>
            </div>
            <section aria-label={sel ? "Dovezile legăturii" : "Lista legăturilor"} aria-live="polite" className="w-[360px] shrink-0 overflow-y-auto overscroll-contain border-l border-line px-5 py-5" key={sel ? JSON.stringify(sel) : "list"}>
              {evidence ?? <LinkList net={net} contacts={contacts} onSelect={setSelected} />}
            </section>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

const LABEL: Record<string, string> = { COLLABORATION: "Colaborări directe", MENTION: "Mențiuni", SOUND: "Sunete comune" };
