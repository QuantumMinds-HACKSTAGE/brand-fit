// Filtrul grilei de clipuri după semnal, ținut în adresă (?semnal=alcool): se poate trimite mai departe. Se schimbă
// fără reîncărcarea paginii; Next sincronizează useSearchParams cu history.replaceState.

export function setSignalFilter(category: string | null) {
  const p = new URLSearchParams(location.search);
  if (category) p.set("semnal", category);
  else p.delete("semnal");
  history.replaceState(history.state, "", `${location.pathname}${p.size ? `?${p}` : ""}${location.hash}`);
  // grila e deasupra coloanei pe ecran mare și deasupra ei pe telefon: o aducem în vedere
  const grid = document.getElementById("clipuri");
  if (grid && grid.getBoundingClientRect().top < 0) grid.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}
