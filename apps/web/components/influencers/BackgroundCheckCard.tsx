"use client";

// Verificarea de fond a unui influencer (04, „Verificarea de fond"): semnalele standard plus întrebările din
// brief-ul de urmărire, căutate în toate clipurile procesate. Nu depinde de vreo campanie și nu intră în scor.
// Vizual: câte o plăcuță per flag, aprinsă în culoarea lui; rezumatul și citatele se deschid la click.

import { useState } from "react";
import { useMutation, useQuery } from "urql";
import { BackgroundCheckDocument, RunBackgroundCheckDocument, type BackgroundCheckFieldsFragment } from "@/gql/graphql";
import { fmtAgo, fmtDate, fmtDateTime } from "@/lib/format";
import { useRefetchOnActivity } from "../activity/ActivityContext";
import { Button, ErrorBox, EvidenceBadge } from "../ui";
import { BRIEF_COLOR, FLAG_META, flagColor } from "../visual";

type Item = BackgroundCheckFieldsFragment["items"][number];
const REVIEW_BELOW = 0.8;
const isFound = (i: Item) => !!i.search && i.search.matches.length > 0 && i.search.status !== "DECLINED";

export function BackgroundCheckCard({ influencerId }: { influencerId: string }) {
  const [{ data, fetching, error }, refetch] = useQuery({ query: BackgroundCheckDocument, variables: { id: influencerId } });
  useRefetchOnActivity(refetch);
  const [run, runCheck] = useMutation(RunBackgroundCheckDocument);
  const [open, setOpen] = useState<string | null>(null);
  const [summary, setSummary] = useState(false);

  const check = data?.influencer?.backgroundCheck;
  const pending = check?.status === "PENDING";
  const standard = check?.items.filter((i) => i.source === "standard") ?? [];
  const brief = check?.items.filter((i) => i.source === "brief") ?? [];
  const found = check?.items.filter(isFound) ?? [];
  const openItem = check?.items.find((i) => i.key === open) ?? null;

  async function onRun() {
    await runCheck({ influencerId });
    refetch({ requestPolicy: "network-only" });
  }

  return (
    <section className="rounded-2xl border border-line bg-white p-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold tracking-tight text-ink">Verificare de fond</h2>
          {check && (
            <p className="text-xs text-muted" title={check.checkedAt ? fmtDateTime(check.checkedAt) : undefined}>
              {pending ? "Pornește după procesarea clipurilor" : `${check.clipsSearched} clipuri, verificat ${fmtAgo(check.checkedAt)}. Nu ține de nicio campanie.`}
            </p>
          )}
        </div>
        {check && !pending && (
          <div className="flex items-center gap-3">
            <span className={`font-display text-2xl font-semibold tabular-nums ${found.length ? "text-rose-600" : "text-emerald-600"}`}>
              {found.length}
              <span className="ml-1 text-sm font-normal text-muted">găsite</span>
            </span>
            <Button variant="secondary" loading={run.fetching} onClick={onRun}>
              Rulează din nou
            </Button>
          </div>
        )}
      </header>

      {!check ? (
        fetching ? <p className="mt-3 text-sm text-muted">Se încarcă…</p> : <ErrorBox error={error} />
      ) : (
        <>
          <ErrorBox error={run.error} />
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {standard.map((i) => (
              <Tile key={i.key} item={i} pending={pending} open={open === i.key} onClick={() => setOpen(open === i.key ? null : i.key)} />
            ))}
          </div>

          {brief.length > 0 && (
            <div className="mt-4">
              <h3 className="mb-2 text-sm font-medium text-ink">Din brief-ul de urmărire</h3>
              <div className="flex flex-wrap gap-2">
                {brief.map((i) => {
                  const hit = isFound(i);
                  return (
                    <button
                      key={i.key}
                      disabled={!hit}
                      onClick={() => setOpen(open === i.key ? null : i.key)}
                      className={`flex items-center gap-2 rounded-full border px-3 py-1 text-left text-sm transition ${
                        open === i.key ? "border-cobalt bg-cobalt text-white" : hit ? "border-cobalt/30 bg-cobalt/5 text-ink hover:border-cobalt" : "border-line text-muted"
                      }`}
                    >
                      <span className="h-2 w-2 rounded-full" style={{ background: hit ? (open === i.key ? "#fff" : BRIEF_COLOR) : "#d5dbe7" }} />
                      {i.label}
                      <span className="text-xs tabular-nums opacity-70">{pending || !i.search ? "în așteptare" : hit ? i.search.matches.length : "nimic"}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {openItem?.search && (
            <div className="mt-4 rounded-xl p-4" style={{ background: `${flagColor(openItem.key)}12` }}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-display text-[15px] font-semibold text-ink">{openItem.label}</p>
                <p className="text-xs text-muted">
                  {openItem.search.matches.length} din {openItem.search.clipsSearched} clipuri, încredere {Math.round(openItem.confidence * 100)}%
                  {openItem.confidence < REVIEW_BELOW && <span className="ml-1 font-semibold text-amber-700">de verificat</span>}
                </p>
              </div>
              <ul className="mt-2 space-y-1.5">
                {openItem.search.matches.map((m) => (
                  <li key={m.video.id} className="flex items-start gap-2 text-sm">
                    <a href={m.video.url} target="_blank" rel="noreferrer" className="w-24 shrink-0 text-cobalt hover:underline">
                      {fmtDate(m.video.postedAt)}
                    </a>
                    <span className="min-w-0 flex-1 text-ink/80">{m.quote}</span>
                    <EvidenceBadge type={m.evidenceType} />
                  </li>
                ))}
              </ul>
            </div>
          )}

          {check.summary && (
            <div className="mt-4">
              <p className={`text-sm leading-relaxed text-ink/80 ${summary ? "" : "line-clamp-2"}`}>{check.summary}</p>
              <button onClick={() => setSummary(!summary)} className="mt-1 text-xs font-medium text-cobalt hover:underline">
                {summary ? "Restrânge rezumatul" : "Citește rezumatul"}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Tile({ item, pending, open, onClick }: { item: Item; pending: boolean; open: boolean; onClick: () => void }) {
  const hit = isFound(item);
  const color = flagColor(item.key);
  const n = item.search?.matches.length ?? 0;
  const weak = hit && item.confidence < REVIEW_BELOW;
  return (
    <button
      disabled={!hit}
      onClick={onClick}
      title={item.label}
      className={`relative flex h-20 flex-col justify-between rounded-xl p-2.5 text-left transition disabled:cursor-default ${open ? "ring-2 ring-ink ring-offset-2" : ""} ${
        hit ? "text-white hover:brightness-110" : pending ? "border border-dashed border-sky-200 text-sky-700" : "border border-line text-muted"
      }`}
      style={hit ? { background: color } : undefined}
    >
      <span className="text-xs font-semibold leading-tight">{FLAG_META[item.key]?.short ?? item.label}</span>
      <span className="flex items-end justify-between">
        {hit ? (
          <>
            <span className="font-display text-2xl leading-none font-semibold tabular-nums">{n}</span>
            <span className="text-[10px] opacity-90">{weak ? "de verificat" : "clipuri"}</span>
          </>
        ) : (
          <span className="text-[11px]">{pending ? "în așteptare" : "negăsit"}</span>
        )}
      </span>
    </button>
  );
}
