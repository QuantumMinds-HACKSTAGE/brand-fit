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
import { fmtAgo } from "@/lib/format";
import { useRefetchOnActivity } from "../activity/ActivityContext";
import { ArrowIcon, CloseIcon } from "../icons";
import { Button, ErrorBox, Hint, isWeakEvidence } from "../ui";
import { CoverStrip, EvidenceList, FoldSection, clipsCount, plural } from "./parts";

const EXAMPLES = ["Apar subiecte politice?", "Are tente politice?", "Promovează băuturi energizante?", "Apare alcool?", "Vorbește despre sănătate mintală?"];

/** Rezultatul pe scurt. Galben când toate potrivirile sunt neverificate; fără roșu, întrebarea poate fi și despre ceva bun. */
function outcome(s: ClipSearchFieldsFragment) {
  if (s.status === "DECLINED") return { label: "nu se caută", cls: "text-muted" };
  const n = s.matches.length;
  if (!n) return { label: `nimic găsit în ${clipsCount(s.clipsSearched)}`, cls: "text-muted" };
  const weak = s.matches.filter((m) => isWeakEvidence(m.evidenceType)).length;
  if (weak === n) return { label: `${clipsCount(n)}, de verificat`, cls: "text-check" };
  return { label: `${n} din ${clipsCount(s.clipsSearched)}${weak ? `, ${weak} de verificat` : ""}`, cls: "text-ink" };
}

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
    <FoldSection
      title="Caută în clipuri"
      hint={<Hint text="Întreabă orice despre clipuri. „Urmărește” salvează întrebarea: se verifică la fiecare clip nou și dă alertă când se potrivește. Nu intră în scorul campaniilor." />}
      lead={criteria.length ? plural(criteria.length, "întrebare urmărită", "întrebări urmărite") : "Întreabă orice, primești citate și clipuri"}
      defaultOpen={highlightCriterionId != null || !analyzed}
    >
      {watchBrief && (
        <details className="group mb-4 text-sm">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-medium text-ink md:min-h-8 [&::-webkit-details-marker]:hidden">
            Brief-ul de urmărire, scris la adăugare
            <ArrowIcon width={18} height={18} className="rotate-90 text-muted group-open:-rotate-90" />
          </summary>
          <p className="max-w-[75ch] leading-relaxed whitespace-pre-line text-ink/80">{watchBrief}</p>
        </details>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSearch();
        }}
        className="space-y-3"
      >
        <div className="flex flex-col gap-2 lg:flex-row">
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={300}
            aria-label={`Ce să caut în clipurile lui @${handle}`}
            placeholder={analyzed ? `Ce să caut în clipurile lui @${handle}?` : `Ce să urmărim la @${handle} după procesare?`}
            className="h-12 w-full min-w-0 flex-1 rounded-full bg-wash px-5 text-base text-ink placeholder:text-muted md:h-11 md:text-sm"
          />
          <div className="flex gap-2">
            {analyzed && (
              <Button type="submit" disabled={!q} loading={search.fetching} className="max-lg:flex-1 md:min-h-11">
                Caută
              </Button>
            )}
            <Button type="button" variant={analyzed ? "secondary" : "primary"} disabled={!q} loading={add.fetching} onClick={() => void onTrack()} className="max-lg:flex-1 md:min-h-11">
              {analyzed ? "Caută și urmărește" : "Urmărește"}
            </Button>
          </div>
        </div>
        {/* pe telefon exemplele curg pe orizontală, în banda lor */}
        <div className="-mx-4 flex gap-x-5 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0">
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => {
                setQuestion(ex);
                if (analyzed) void onSearch(ex);
              }}
              className="min-h-11 shrink-0 text-sm text-cobalt hover:underline md:min-h-7"
            >
              {ex}
            </button>
          ))}
        </div>
      </form>

      <p className="mt-2 text-xs leading-relaxed text-muted">
        {!analyzed && "Căutarea rulează după procesarea clipurilor. "}
        Raportăm doar ce apare în clipuri, cu citate. Nu deducem convingeri, orientare sexuală, sănătate, etnie sau vârstă.
      </p>

      {error && (
        <div className="mt-4">
          <ErrorBox error={error} />
        </div>
      )}
      {result && !error && (
        <div className="mt-5 border-t border-line pt-4" aria-live="polite">
          <p className="text-base font-medium text-ink">{result.question}</p>
          <SearchResult s={result} />
        </div>
      )}

      {listError && <ErrorBox error={listError} />}
      {criteria.length > 0 && (
        <div className="mt-6">
          <h3 className="text-sm font-medium text-ink">Întrebări urmărite</h3>
          <ul className="mt-1 divide-y divide-line">
            {criteria.map((c) => (
              <TrackedQuestion key={c.id} c={c} highlight={highlightCriterionId === c.id} removing={removing === c.id} onRemove={() => void onRemove(c.id)} />
            ))}
          </ul>
        </div>
      )}
    </FoldSection>
  );
}

function TrackedQuestion({
  c,
  highlight,
  removing,
  onRemove,
}: {
  c: { id: string; question: string; createdAt: string; lastSearch?: ClipSearchFieldsFragment | null };
  highlight: boolean;
  removing: boolean;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(highlight);
  const s = c.lastSearch;
  const out = s && outcome(s);
  return (
    <li className={highlight ? "-mx-3 rounded-xl bg-check-soft px-3" : ""}>
      <div className="flex items-center gap-2">
        <button type="button" disabled={!s} onClick={() => setOpen(!open)} aria-expanded={open} className="group flex min-h-16 min-w-0 flex-1 items-center gap-4 py-2.5 text-left">
          <span className="min-w-0 flex-1 text-sm">
            <span className="block font-medium text-ink group-enabled:group-hover:text-cobalt">{c.question}</span>
            <span className={out?.cls ?? "text-muted"}>{out?.label ?? "în așteptare"}</span>
            <span className="text-muted">, {s ? `verificat ${fmtAgo(s.createdAt)}` : `adăugată ${fmtAgo(c.createdAt)}`}</span>
          </span>
          {s && <CoverStrip ids={s.matches.map((m) => m.video.id)} still max={4} className="max-sm:hidden" />}
          {s && <ArrowIcon className={`shrink-0 text-muted transition-transform ${open ? "-rotate-90" : "rotate-90"}`} />}
        </button>
        <Button type="button" variant="ghost" className="w-11 px-0" loading={removing} onClick={onRemove} aria-label={`Nu mai urmări „${c.question}”`} title="Nu mai urmări">
          {!removing && <CloseIcon width={18} height={18} />}
        </Button>
      </div>
      {open && s && (
        <div className="pb-4">
          <SearchResult s={s} />
        </div>
      )}
    </li>
  );
}

function SearchResult({ s }: { s: ClipSearchFieldsFragment }) {
  return (
    <div>
      <p className={`text-sm ${outcome(s).cls}`}>{s.answer}</p>
      {s.searchedAs !== s.question && s.status !== "DECLINED" && <p className="mt-1 text-sm text-muted">Am căutat: „{s.searchedAs}”</p>}
      {s.matches.length > 0 && <EvidenceList evidence={s.matches} initial={6} />}
    </div>
  );
}
