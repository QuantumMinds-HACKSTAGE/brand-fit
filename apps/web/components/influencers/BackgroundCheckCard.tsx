"use client";

// Verificarea de fond a unui influencer (04, „Verificarea de fond"): semnalele standard plus întrebările din
// brief-ul de urmărire, căutate în toate clipurile procesate. Nu depinde de vreo campanie și nu intră în scor.
// Un rând per semnal găsit, cu coperțile clipurilor; roșu doar ce e spus, scris sau marcat explicit.

import { useState } from "react";
import { useMutation, useQuery } from "urql";
import { BackgroundCheckDocument, RunBackgroundCheckDocument, type BackgroundCheckFieldsFragment } from "@/gql/graphql";
import { fmtAgo } from "@/lib/format";
import { useRefetchOnActivity } from "../activity/ActivityContext";
import { CoverStrip, EvidenceList, FoldSection, clipsCount } from "../dossier/parts";
import { ArrowIcon } from "../icons";
import { Button, ErrorBox, Loading, isWeakEvidence } from "../ui";

type Item = BackgroundCheckFieldsFragment["items"][number];
const isFound = (i: Item) => !!i.search && i.search.matches.length > 0 && i.search.status !== "DECLINED";

/** Câte clipuri au o dovadă sigură (certitudine de cel puțin 0.8) și câte sunt doar potriviri de verificat. */
const split = (i: Item) => {
  const all = i.search?.matches ?? [];
  const weak = all.filter((m) => isWeakEvidence(m.evidenceType)).length;
  return { sure: all.length - weak, weak };
};
/** Promovarea comercială și întrebările echipei sunt informații, nu semnale de alarmă. */
const isInfo = (i: Item) => i.key === "promovare" || i.source === "brief";

function Counts({ item }: { item: Item }) {
  const { sure, weak } = split(item);
  return (
    <span className="flex flex-wrap gap-x-3 text-sm">
      {sure > 0 && <span className={isInfo(item) ? "text-cobalt" : "font-medium text-flag"}>{isInfo(item) ? clipsCount(sure) : `${sure} ${sure === 1 ? "confirmat" : "confirmate"}`}</span>}
      {weak > 0 && <span className="text-check">{weak} de verificat</span>}
    </span>
  );
}

export function BackgroundCheckCard({ influencerId }: { influencerId: string }) {
  const [{ data, fetching, error }, refetch] = useQuery({ query: BackgroundCheckDocument, variables: { id: influencerId } });
  useRefetchOnActivity(refetch);
  const [run, runCheck] = useMutation(RunBackgroundCheckDocument);
  const [summary, setSummary] = useState(false);

  const check = data?.influencer?.backgroundCheck;
  const pending = check?.status === "PENDING";
  const items = check?.items ?? [];
  const standard = items.filter((i) => i.source === "standard");
  const brief = items.filter((i) => i.source === "brief");
  const signals = standard.filter((i) => isFound(i) && !isInfo(i)).sort((a, b) => Number(split(b).sure > 0) - Number(split(a).sure > 0));
  const promo = standard.filter((i) => isFound(i) && isInfo(i));
  const missing = standard.filter((i) => !isFound(i));
  const sure = signals.filter((i) => split(i).sure > 0).length;

  async function onRun() {
    await runCheck({ influencerId });
    refetch({ requestPolicy: "network-only" });
  }

  const lead = !check ? null : pending ? (
    "Pornește după procesarea clipurilor"
  ) : (
    <>
      {sure > 0 && <span className="font-medium text-flag">{sure === 1 ? "1 semnal confirmat" : `${sure} semnale confirmate`}</span>}
      {sure > 0 && signals.length > sure && ", "}
      {signals.length > sure && <span className="text-check">{signals.length - sure} de verificat</span>}
      {signals.length === 0 && "Niciun semnal găsit"} în {clipsCount(check.clipsSearched)}. Verificat {fmtAgo(check.checkedAt)}, nu ține de nicio campanie.
    </>
  );
  const names = (list: Item[]) => list.map((i) => i.label.toLowerCase()).join(", ");
  const phoneLead =
    !check || pending || !signals.length ? (
      pending || !check ? lead : `Niciun semnal găsit în ${clipsCount(check.clipsSearched)}`
    ) : (
      <>
        {sure > 0 && <span className="block text-flag">Confirmat: {names(signals.slice(0, sure))}</span>}
        {signals.length > sure && <span className="block text-check">De verificat: {names(signals.slice(sure))}</span>}
        <span className="block">în {clipsCount(check.clipsSearched)}</span>
      </>
    );

  return (
    <FoldSection
      title="Verificare de fond"
      lead={lead}
      phoneLead={phoneLead}
      actions={
        check && !pending ? (
          <Button variant="secondary" loading={run.fetching} onClick={onRun}>
            Rulează din nou
          </Button>
        ) : undefined
      }
    >
      {!check ? (
        fetching ? <Loading label="Se caută în clipuri…" /> : <ErrorBox error={error} />
      ) : (
        <div className="space-y-5">
          <ErrorBox error={run.error} />
          {(signals.length > 0 || promo.length > 0) && (
            <ul className="divide-y divide-line border-y border-line md:border-t-0">
              {[...signals, ...promo].map((i) => (
                <ItemRow key={i.key} item={i} />
              ))}
            </ul>
          )}

          {missing.length > 0 && (
            <p className="max-w-[75ch] text-sm leading-relaxed text-muted">
              {pending ? "Vom căuta" : `Negăsite în ${clipsCount(check.clipsSearched)}`}: {missing.map((i) => i.label.toLowerCase()).join(", ")}.
              {!pending && " Negăsit nu înseamnă exclus: căutăm doar ce se spune, se scrie sau se vede în clipurile procesate."}
            </p>
          )}

          {brief.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-ink">Întrebările echipei</h3>
              <ul className="mt-1 divide-y divide-line">
                {brief.map((i) =>
                  isFound(i) ? (
                    <ItemRow key={i.key} item={i} />
                  ) : (
                    <li key={i.key} className="flex flex-wrap items-baseline justify-between gap-x-4 py-3 text-sm">
                      <span className="text-ink">{i.label}</span>
                      <span className="text-muted">{pending || !i.search ? "în așteptare" : i.search.status === "DECLINED" ? "nu se caută" : `negăsit în ${clipsCount(i.search.clipsSearched)}`}</span>
                    </li>
                  ),
                )}
              </ul>
            </div>
          )}

          {check.summary && (
            <div>
              <button type="button" onClick={() => setSummary(!summary)} aria-expanded={summary} className="min-h-11 text-sm font-medium text-cobalt hover:underline md:min-h-0">
                {summary ? "Ascunde rezumatul" : "Citește rezumatul verificării"}
              </button>
              {summary && (
                <div className="mt-2 max-w-[75ch] space-y-2 text-sm leading-relaxed text-ink/80 [overflow-wrap:anywhere]">
                  {/* un paragraf per semnal; textul vine din API într-un singur bloc */}
                  {check.summary.split(/(?<=\.) (?=[A-ZĂÂÎȘȚ][^.:„”]{2,40}: apare |Negăsite: )/).map((p, i) => (
                    <p key={i}>{p}</p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </FoldSection>
  );
}

function ItemRow({ item }: { item: Item }) {
  const [open, setOpen] = useState(false);
  const s = item.search!;
  const matches = [...s.matches].sort((a, b) => Number(isWeakEvidence(a.evidenceType)) - Number(isWeakEvidence(b.evidenceType)));
  return (
    <li>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="group flex min-h-16 w-full items-center gap-4 py-2.5 text-left">
        <span className="min-w-0 flex-1 md:flex md:items-baseline md:gap-6">
          <span className="block text-base font-medium text-ink group-hover:text-cobalt md:w-64">{item.label}</span>
          <Counts item={item} />
        </span>
        <CoverStrip ids={matches.map((m) => m.video.id)} still max={5} className="max-sm:hidden" />
        <CoverStrip ids={matches.map((m) => m.video.id)} still max={1} className="sm:hidden" />
        <ArrowIcon className={`shrink-0 text-muted transition-transform ${open ? "-rotate-90" : "rotate-90"}`} />
      </button>
      {open && (
        <div className="pb-4">
          <p className="text-sm text-muted">
            Apare în {clipsCount(matches.length)} din {s.clipsSearched}. Încredere {Math.round(item.confidence * 100)}%.
            {split(item).weak > 0 && " De verificat: un cuvânt s-a potrivit sau ceva se vede doar în imagine, fără o confirmare."}
          </p>
          <EvidenceList evidence={matches} initial={6} />
        </div>
      )}
    </li>
  );
}
