"use client";

// Căutarea în clipurile unui influencer, cu întrebări libere și criterii urmărite (14-cautare-clipuri.md).

import { useState } from "react";
import { useMutation, useQuery } from "urql";
import {
  AddCustomCriterionDocument,
  CustomCriteriaDocument,
  RemoveCustomCriterionDocument,
  SearchClipsDocument,
  type ClipSearchFieldsFragment,
} from "@/gql/graphql";
import { fmtAgo, fmtDate } from "@/lib/format";
import { useRefetchOnActivity } from "../activity/ActivityContext";
import { Button, Card, ErrorBox, EvidenceBadge, Hint, Pill } from "../ui";

const EXAMPLES = ["Apar subiecte politice?", "Are tente politice?", "Promovează băuturi energizante?", "Apare alcool?", "Vorbește despre sănătate mintală?"];

const STATUS: Record<string, { label: string; tone: "emerald" | "slate" | "amber" | "rose" }> = {
  FOUND: { label: "Găsit", tone: "emerald" },
  NOT_FOUND: { label: "Nimic găsit", tone: "slate" },
  REFRAMED: { label: "Reformulat", tone: "amber" },
  DECLINED: { label: "Nu se caută", tone: "rose" },
};

export function ClipSearch({ influencerId, handle, highlightCriterionId }: { influencerId: string; handle: string; highlightCriterionId?: string | null }) {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<ClipSearchFieldsFragment | null>(null);
  const [{ data, error: listError }, refetch] = useQuery({ query: CustomCriteriaDocument, variables: { id: influencerId } });
  useRefetchOnActivity(refetch);
  const [search, runSearch] = useMutation(SearchClipsDocument);
  const [add, runAdd] = useMutation(AddCustomCriterionDocument);
  const [, runRemove] = useMutation(RemoveCustomCriterionDocument);
  const [removing, setRemoving] = useState<string | null>(null);

  const criteria = data?.influencer?.customCriteria ?? [];
  const analyzed = data?.influencer?.isAnalyzed ?? true;
  const watchBrief = data?.influencer?.watchBrief;
  const q = question.trim();
  const busy = search.fetching || add.fetching;
  const error = search.error ?? add.error;

  async function onSearch(text = q) {
    if (!text || busy) return;
    const r = await runSearch({ influencerId, question: text });
    if (r.data) setResult(r.data.searchClips);
  }

  async function onTrack() {
    if (!q || busy) return;
    const r = await runAdd({ influencerId, question: q });
    if (r.data) {
      setResult(r.data.addCustomCriterion.lastSearch ?? null);
      setQuestion("");
      refetch({ requestPolicy: "network-only" });
    }
  }

  async function onRemove(id: string) {
    setRemoving(id);
    await runRemove({ id });
    setRemoving(null);
    refetch({ requestPolicy: "network-only" });
  }

  return (
    <Card
      title={
        <span className="flex items-center gap-1.5">
          Ce urmărim și căutare în clipuri
          <Hint text="Criteriile urmărite se verifică la fiecare clip nou și dau alertă când se potrivesc. Nu intră în scorul campaniilor." />
        </span>
      }
    >
      {watchBrief && (
        <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Brief de urmărire</h3>
          <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-slate-700">{watchBrief}</p>
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSearch();
        }}
        className="space-y-2"
      >
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={300}
          placeholder={analyzed ? `Ce să caut în clipurile lui @${handle}?` : `Ce să urmărim la @${handle} după procesare?`}
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-200"
        />
        <div className="flex flex-wrap items-center gap-1.5">
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => {
                setQuestion(ex);
                if (analyzed) void onSearch(ex);
              }}
              className="rounded-full border border-slate-200 px-2.5 py-0.5 text-xs text-slate-600 hover:border-slate-300 hover:bg-slate-50"
            >
              {ex}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {analyzed && (
            <Button type="submit" disabled={!q} loading={search.fetching}>
              Caută
            </Button>
          )}
          <Button type="button" variant={analyzed ? "secondary" : "primary"} disabled={!q} loading={add.fetching} onClick={() => void onTrack()}>
            {analyzed ? "Caută și urmărește" : "Urmărește"}
          </Button>
          <span className="text-xs text-slate-500">
            {analyzed ? "Un criteriu urmărit se verifică la fiecare clip nou și dă alertă când se potrivește." : "Contul nu are încă clipuri procesate: căutarea rulează după procesare."}
          </span>
        </div>
      </form>

      <p className="mt-3 text-xs leading-relaxed text-slate-500">
        Raportăm ce apare în clipuri, cu citate. Nu deducem convingeri politice sau religioase, orientare sexuală, sănătate, etnie sau vârstă: o întrebare despre
        convingeri se transformă într-o căutare de conținut.
      </p>

      {error && (
        <div className="mt-3">
          <ErrorBox error={error} />
        </div>
      )}
      {result && !error && (
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
          <SearchResult s={result} />
        </div>
      )}

      <div className="mt-5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Criterii urmărite ({criteria.length})</h3>
        {listError && <ErrorBox error={listError} />}
        {criteria.length === 0 && <p className="mt-2 text-sm text-slate-500">Niciun criteriu urmărit pentru @{handle}.</p>}
        <ul className="mt-2 space-y-2">
          {criteria.map((c) => (
            <li
              key={c.id}
              className={`rounded-lg border px-3 py-2 ${highlightCriterionId === c.id ? "border-amber-300 bg-amber-50/60" : "border-slate-200"}`}
            >
              <details open={highlightCriterionId === c.id}>
                <summary className="flex cursor-pointer list-none items-center gap-2">
                  {c.lastSearch ? (
                    <Pill tone={STATUS[c.lastSearch.status]?.tone}>{STATUS[c.lastSearch.status]?.label ?? c.lastSearch.status}</Pill>
                  ) : (
                    <Pill tone="amber">în așteptare</Pill>
                  )}
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-900" title={c.question}>
                    {c.question}
                  </span>
                  {c.lastSearch ? (
                    <span className="shrink-0 text-[11px] text-slate-400">
                      {c.lastSearch.matches.length}/{c.lastSearch.clipsSearched} clipuri · verificat {fmtAgo(c.lastSearch.createdAt)}
                    </span>
                  ) : (
                    <span className="shrink-0 text-[11px] text-slate-400">adăugat {fmtAgo(c.createdAt)}</span>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    className="px-1.5! py-0.5! text-xs"
                    loading={removing === c.id}
                    onClick={(e) => {
                      e.preventDefault();
                      void onRemove(c.id);
                    }}
                    aria-label={`Nu mai urmări „${c.question}”`}
                  >
                    ✕
                  </Button>
                </summary>
                {c.lastSearch && (
                  <div className="mt-2 border-t border-slate-100 pt-2">
                    <SearchResult s={c.lastSearch} compact />
                  </div>
                )}
              </details>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

function SearchResult({ s, compact = false }: { s: ClipSearchFieldsFragment; compact?: boolean }) {
  const [all, setAll] = useState(false);
  const st = STATUS[s.status] ?? { label: s.status, tone: "slate" as const };
  const shown = all ? s.matches : s.matches.slice(0, 5);
  return (
    <div className="space-y-2">
      {!compact && (
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={st.tone}>{st.label}</Pill>
          <span className="text-sm font-medium text-slate-900">{s.question}</span>
        </div>
      )}
      {s.searchedAs !== s.question && s.status !== "DECLINED" && (
        <p className="text-xs text-amber-800">
          Am căutat: <span className="font-medium">„{s.searchedAs}”</span>
        </p>
      )}
      <p className="text-sm text-slate-700">{s.answer}</p>
      {shown.length > 0 && (
        <ul className="space-y-1.5">
          {shown.map((m) => (
            <li key={m.video.id} className="rounded-md bg-white px-2.5 py-1.5 text-sm ring-1 ring-inset ring-slate-200">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <a href={m.video.url} target="_blank" rel="noreferrer" className="shrink-0 text-sky-700 hover:underline">
                  {fmtDate(m.video.postedAt)} ↗
                </a>
                <EvidenceBadge type={m.evidenceType} />
                {m.video.caption && <span className="truncate">{m.video.caption}</span>}
              </div>
              <p className="mt-0.5 text-slate-800">{m.quote}</p>
            </li>
          ))}
        </ul>
      )}
      {s.matches.length > 5 && (
        <button type="button" onClick={() => setAll((x) => !x)} className="text-xs text-sky-700 hover:underline">
          {all ? "Arată mai puține" : `Arată toate cele ${s.matches.length} clipuri`}
        </button>
      )}
    </div>
  );
}
