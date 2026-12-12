"use client";

import { useSearchParams } from "next/navigation";
import { useSyncExternalStore } from "react";

// Filtrul grilei de clipuri după semnal, ținut în adresă (?semnal=alcool): se poate trimite mai departe. Se schimbă
// fără reîncărcarea paginii; Next sincronizează useSearchParams cu history.replaceState, dar doar cu starea null
// (starea lui internă ar face schimbarea invizibilă pentru router).

export function setSignalFilter(category: string | null) {
  const p = new URLSearchParams(location.search);
  if (category) p.set("semnal", category);
  else p.delete("semnal");
  window.history.replaceState(null, "", `${location.pathname}${p.size ? `?${p}` : ""}${location.hash}`);
  window.dispatchEvent(new Event(EVENT));
  // grila e deasupra coloanei pe ecran mare și deasupra ei pe telefon: o aducem în vedere
  const grid = document.getElementById("clipuri");
  if (grid && grid.getBoundingClientRect().top < 0) grid.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

const EVENT = "brandfit:semnal";
const subscribe = (cb: () => void) => {
  window.addEventListener(EVENT, cb);
  window.addEventListener("popstate", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("popstate", cb);
  };
};
const current = () => new URLSearchParams(location.search).get("semnal");

/**
 * Semnalul ales, citit direct din adresă și anunțat de setSignalFilter: grila se schimbă la același click, fără să
 * depindă de sincronizarea routerului. Pe server (și la hidratare) valoarea vine din useSearchParams.
 */
export function useSignalFilter(): string | null {
  const fromRouter = useSearchParams().get("semnal");
  return useSyncExternalStore(subscribe, current, () => fromRouter);
}
