"use client";

import { useSearchParams } from "next/navigation";
import { setSignalFilter } from "@/components/creator/signalFilter";
import { categoryLabel, TONE_HEX } from "@/lib/flags";
import { plural } from "./model";

type Count = { category: string; clips: number; toCheck: number };

/** Semnalele pe categorii: ce e confirmat și ce e de verificat stau pe coloane separate, ca să nu se adune. */
export function FlagStats({ counts, reviewed, total }: { counts: Count[]; reviewed: number; total: number }) {
  // click pe numele unei categorii: grila de clipuri arată doar clipurile cu ea
  const active = useSearchParams().get("semnal");
  const rows = [...counts].sort((a, b) => b.clips - a.clips || b.toCheck - a.toCheck);
  const max = Math.max(1, ...rows.map((r) => r.clips + r.toCheck));
  // un singur clip trebuie să se vadă și lângă o categorie cu zeci
  const width = (n: number) => `max(4px, calc(${(n / max) * 100}% - 2px))`;
  return (
    <section>
      <h2 className="text-lg font-semibold text-ink">Semnale în clipuri</h2>
      <p className="mt-1 text-sm text-muted">
        {total === 0
          ? "Nu avem încă niciun clip de la acest cont."
          : reviewed < total
            ? `Am citit integral ${reviewed.toLocaleString("ro-RO")} din ${plural(total, "clip", "clipuri")}.`
            : total === 1
              ? "Am citit singurul clip pe care îl avem."
              : `Am citit integral toate cele ${plural(total, "clip", "clipuri")}.`}
        {total > 0 && !rows.length && " Nu am găsit semnale în ele."}
      </p>
      {rows.length > 0 && (
        <table className="mt-2 w-full table-fixed text-sm">
          <caption className="sr-only">Numărul de clipuri pe categorie de semnal</caption>
          <colgroup>
            <col className="w-[37%]" />
            <col />
            <col className="w-[4.5rem]" />
            <col className="w-[4.25rem]" />
          </colgroup>
          <thead>
            <tr className="align-bottom text-xs leading-4 text-muted">
              <td />
              <td />
              <Head color={TONE_HEX.solid}>confirmate sau citate</Head>
              <Head color={TONE_HEX.check}>de verificat</Head>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.category} className={`h-9 ${active === r.category ? "bg-wash" : ""}`}>
                <th scope="row" className="pr-2 text-left leading-4 font-normal text-ink">
                  <button
                    onClick={() => setSignalFilter(active === r.category ? null : r.category)}
                    aria-pressed={active === r.category}
                    title={active === r.category ? "Arată din nou toate clipurile" : "Arată în grilă doar clipurile cu acest semnal"}
                    className={`-ml-1 flex min-h-11 w-full items-center rounded px-1 text-left md:min-h-9 ${active === r.category ? "font-medium text-cobalt" : "hover:bg-wash"}`}
                  >
                    <span className="min-w-0 underline decoration-line decoration-dotted underline-offset-4">{categoryLabel(r.category)}</span>
                  </button>
                </th>
                <td aria-hidden>
                  <span className="flex h-2.5 gap-[2px]">
                    {r.clips > 0 && <span className="rounded-r-[4px]" style={{ width: width(r.clips), background: TONE_HEX.solid }} />}
                    {r.toCheck > 0 && <span className="rounded-r-[4px]" style={{ width: width(r.toCheck), background: TONE_HEX.check }} />}
                  </span>
                </td>
                <td className={`text-right tabular-nums ${r.clips ? "font-medium text-ink" : "text-muted"}`}>{r.clips}</td>
                <td className={`text-right tabular-nums ${r.toCheck ? "text-ink" : "text-muted"}`}>{r.toCheck}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows.length > 0 && <p className="mt-2 text-xs text-muted">Apasă pe un semnal ca să vezi în grilă doar clipurile cu el.</p>}
      {rows.some((r) => r.toCheck > 0) && <p className="mt-2 text-xs text-muted">„De verificat” înseamnă o potrivire automată, nu un fapt confirmat.</p>}
    </section>
  );
}

const Head = ({ color, children }: { color: string; children: string }) => (
  <th scope="col" className="pb-1 pl-1 text-right font-normal">
    <span className="mb-1 ml-auto block h-2.5 w-2.5 rounded-[3px]" style={{ background: color }} aria-hidden />
    {children}
  </th>
);
