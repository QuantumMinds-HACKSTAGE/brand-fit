"use client";

// Verificarea de fond a unui influencer (04, „Verificarea de fond"): semnalele standard plus întrebările din
// brief-ul de urmărire, căutate în toate clipurile procesate. Nu depinde de vreo campanie și nu intră în scor.

import { Fragment, useState } from "react";
import { useMutation, useQuery } from "urql";
import { BackgroundCheckDocument, RunBackgroundCheckDocument } from "@/gql/graphql";
import { fmtAgo, fmtDate, fmtDateTime } from "@/lib/format";
import { useRefetchOnActivity } from "../activity/ActivityContext";
import { Button, Card, ErrorBox, EvidenceBadge, Hint, Pill } from "../ui";

const REVIEW_BELOW = 0.8;

export function BackgroundCheckCard({ influencerId }: { influencerId: string }) {
  const [{ data, fetching, error }, refetch] = useQuery({ query: BackgroundCheckDocument, variables: { id: influencerId } });
  useRefetchOnActivity(refetch);
  const [run, runCheck] = useMutation(RunBackgroundCheckDocument);
  const [open, setOpen] = useState<string | null>(null);
  const [showClear, setShowClear] = useState(false);

  const check = data?.influencer?.backgroundCheck;

  async function onRun() {
    await runCheck({ influencerId });
    refetch({ requestPolicy: "network-only" });
  }

  const title = (
    <span className="flex items-center gap-1.5">
      Verificare de fond
      <Hint text="Semnalele standard (alcool, pariuri, politică etc.) și întrebările din brief-ul de urmărire, căutate în toate clipurile procesate. Independentă de campanii: nu schimbă scorul, doar descrie ce apare." />
    </span>
  );

  if (!check) return <Card title={title}>{fetching ? <p className="text-sm text-slate-500">Se încarcă…</p> : <ErrorBox error={error} />}</Card>;

  if (check.status === "PENDING") {
    return (
      <Card title={title} actions={<Pill tone="amber">în așteptare</Pill>}>
        <p className="text-sm text-slate-600">
          Verificarea pornește automat după ce clipurile contului sunt descărcate și procesate. Se vor căuta {check.items.filter((i) => i.source === "standard").length} semnale
          standard
          {check.items.some((i) => i.source === "brief") && <> și {check.items.filter((i) => i.source === "brief").length} întrebări din brief</>}:
        </p>
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {check.items.map((i) => (
            <li key={i.key} className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-600">
              {i.label}
            </li>
          ))}
        </ul>
      </Card>
    );
  }

  const isFound = (i: (typeof check.items)[number]) => !!i.search && i.search.matches.length > 0 && i.search.status !== "DECLINED";
  const found = check.items.filter(isFound);
  const clear = check.items.filter((i) => !isFound(i));
  const rows = showClear ? [...found, ...clear] : found;

  return (
    <Card
      title={title}
      actions={
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span title={fmtDateTime(check.checkedAt)}>
            {check.clipsSearched} clipuri · verificat {fmtAgo(check.checkedAt)}
          </span>
          <Button variant="secondary" loading={run.fetching} onClick={onRun}>
            Rulează din nou
          </Button>
        </div>
      }
    >
      <ErrorBox error={run.error} />
      <div className="flex flex-wrap items-center gap-2">
        {found.length ? <Pill tone="rose">{found.length} semnale găsite</Pill> : <Pill tone="emerald">niciun semnal găsit</Pill>}
        <Pill>{clear.length} negăsite</Pill>
      </div>
      {check.summary && <p className="mt-3 text-sm leading-relaxed text-slate-700">{check.summary}</p>}

      <table className="mt-4 w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
            <th className="py-1.5 pr-3 font-medium">Semnal</th>
            <th className="py-1.5 pr-3 font-medium">Sursă</th>
            <th className="py-1.5 pr-3 font-medium">Rezultat</th>
            <th className="py-1.5 pr-3 text-right font-medium">Clipuri</th>
            <th className="py-1.5 text-right font-medium">
              <span className="inline-flex items-center gap-1">
                Încredere
                <Hint text="Noisy-OR peste dovezi, cu certitudinea tipului de dovadă și înjumătățire la 90 de zile. Sub 80% e de verificat de un om." />
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((i) => {
            const hit = isFound(i);
            const expanded = open === i.key;
            return (
              <Fragment key={i.key}>
                <tr
                  className={`border-b border-slate-100 ${hit ? "cursor-pointer hover:bg-slate-50" : ""}`}
                  onClick={() => hit && setOpen(expanded ? null : i.key)}
                >
                  <td className="py-1.5 pr-3">
                    {hit && <span className="mr-1 text-slate-400">{expanded ? "▾" : "▸"}</span>}
                    <span className={hit ? "font-medium text-slate-900" : "text-slate-600"}>{i.label}</span>
                  </td>
                  <td className="py-1.5 pr-3 text-xs text-slate-500">{i.source === "brief" ? "brief de urmărire" : "standard"}</td>
                  <td className="py-1.5 pr-3">
                    {!i.search ? (
                      <Pill tone="amber">în așteptare</Pill>
                    ) : i.search.status === "DECLINED" ? (
                      <Pill tone="rose">nu se caută</Pill>
                    ) : hit ? (
                      <span className="flex items-center gap-1.5">
                        <Pill tone="rose">găsit</Pill>
                        {i.confidence < REVIEW_BELOW && <Pill tone="amber">de verificat</Pill>}
                      </span>
                    ) : (
                      <Pill tone="emerald">negăsit</Pill>
                    )}
                  </td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600">
                    {i.search ? `${i.search.matches.length}/${i.search.clipsSearched}` : "–"}
                  </td>
                  <td className="py-1.5 text-right tabular-nums text-slate-600">{hit ? `${Math.round(i.confidence * 100)}%` : "–"}</td>
                </tr>
                {expanded && i.search && (
                  <tr className="border-b border-slate-100 bg-slate-50/60">
                    <td colSpan={5} className="px-3 py-2">
                      <p className="mb-2 text-xs text-slate-500">
                        Căutat ca „{i.search.searchedAs}”. {i.search.answer}
                      </p>
                      <ul className="space-y-1.5">
                        {i.search.matches.map((m) => (
                          <li key={m.video.id} className="flex items-start gap-2 text-sm">
                            <EvidenceBadge type={m.evidenceType} />
                            <span className="flex-1 text-slate-700">{m.quote}</span>
                            <a href={m.video.url} target="_blank" rel="noreferrer" className="shrink-0 text-xs text-sky-700 hover:underline">
                              clip din {fmtDate(m.video.postedAt)}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {clear.length > 0 && (
        <button className="mt-2 text-xs text-sky-700 hover:underline" onClick={() => setShowClear((v) => !v)}>
          {showClear ? "Ascunde semnalele negăsite" : `Arată și cele ${clear.length} negăsite`}
        </button>
      )}
      <p className="mt-3 text-xs text-slate-500">„Negăsit” înseamnă că nu apare în clipurile analizate, nu că sigur nu există.</p>
    </Card>
  );
}
