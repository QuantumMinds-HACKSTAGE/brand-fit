"use client";

// Pagina „Adaugă influencer” (02, „Adăugarea unui influencer”; 04, „Verificarea de fond”; 14).
// Adăugarea are două efecte: contul apare imediat în graf (nod „în coadă”) și primește o verificare de fond.
// Partea centrală e căutarea în limbaj natural: fiecare întrebare scrisă aici e căutată în toate clipurile,
// apoi urmărită la fiecare clip nou. Flag-urile standard se caută oricum, fără să fie scrise.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useMutation, useQuery } from "urql";
import { AddInfluencerDocument, BackgroundFlagsDocument, type AddInfluencerMutation, type Platform } from "@/gql/graphql";
import { PLATFORM_LABEL, parseAccount, splitBrief } from "@/lib/format";
import { Button, ErrorBox } from "../ui";
import { CloseIcon } from "../icons";
import { Avatar, FLAG_META } from "../visual";

const PLATFORMS: Platform[] = ["TIKTOK", "INSTAGRAM", "YOUTUBE"];
const MAX_QUESTIONS = 12;

const SUGGESTIONS = [
  "Promovează case de pariuri?",
  "Apare cu alți creatori din roster?",
  "Cum vorbește despre brandurile concurente?",
  "Folosește un limbaj vulgar?",
  "Face reclame la băuturi energizante?",
  "Apare în clipuri cu copii?",
  "Folosește piese Global Records?",
  "Are colaborări plătite nemarcate?",
];

// Cuvinte după care o întrebare se suprapune cu un flag standard (care e căutat oricum). Doar un indiciu în formular:
// planul real al căutării îl face API-ul.
const OVERLAP: [string, RegExp][] = [
  ["alcool", /alcool|bere|vin\b|vodc|whisk|b[ăa]utur[ia] alcool/i],
  ["tutun_vape", /tutun|țigar|tigar|vape|vap[ae]/i],
  ["pariuri", /pariu|cazino|casino|betting|superbet|casa de pariuri/i],
  ["droguri", /drog|canabis|cannabis|iarb[ăa]/i],
  ["violenta", /violen|b[ăa]t[ăa]i|arme?\b/i],
  ["continut_sexual", /sexual|explicit|nud/i],
  ["continut_politic", /politic|partid|alegeri/i],
  ["controversa", /controvers|scandal/i],
  ["gest_obscen", /obscen|gest/i],
  ["simbol_controversat", /simbol/i],
];
const overlapOf = (q: string) => OVERLAP.find(([, re]) => re.test(q))?.[0] ?? null;

// 16px pe telefon, ca Safari să nu mărească pagina la focus
const field = "h-11 w-full min-w-0 rounded-xl bg-wash px-3.5 text-base text-ink placeholder:text-muted md:text-sm";

export function AddInfluencerForm() {
  const router = useRouter();
  const [account, setAccount] = useState("");
  const [platform, setPlatform] = useState<Platform>("TIKTOK");
  const [displayName, setDisplayName] = useState("");
  const [inRoster, setInRoster] = useState(false);
  const [draft, setDraft] = useState("");
  const [questions, setQuestions] = useState<string[]>([]);
  const [state, add] = useMutation(AddInfluencerDocument);
  const [result, setResult] = useState<AddInfluencerMutation["addInfluencer"] | null>(null);
  const [{ data: flagsData }] = useQuery({ query: BackgroundFlagsDocument });
  const flags = flagsData?.backgroundFlags ?? [];
  const composer = useRef<HTMLTextAreaElement>(null);

  const parsed = parseAccount(account);
  const effectivePlatform = parsed.platform ?? platform;
  const handleOk = /^[a-z0-9._-]{2,40}$/.test(parsed.handle);
  const full = questions.length >= MAX_QUESTIONS;

  const addQuestions = (text: string) => {
    const incoming = splitBrief(text);
    if (!incoming.length) return;
    setQuestions((qs) => [...qs, ...incoming.filter((q) => !qs.some((x) => x.toLowerCase() === q.toLowerCase()))].slice(0, MAX_QUESTIONS));
    setDraft("");
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!handleOk) return;
    const pending = splitBrief(draft);
    const all = [...questions, ...pending].slice(0, MAX_QUESTIONS);
    const res = await add({
      input: {
        platform: effectivePlatform,
        handle: parsed.handle,
        displayName: displayName.trim() || null,
        inRoster,
        watchBrief: all.length ? all.join("\n") : null,
        questions: all,
      },
    });
    const r = res.data?.addInfluencer;
    if (!r) return;
    // fără întrebări refuzate, mergem direct la pagina contului; altfel omul trebuie să vadă motivele
    if (!r.declined.length) router.push(`/influencer/${r.influencer.id}`);
    else setResult(r);
  };

  return (
    <form onSubmit={submit} className="pb-36 md:pb-24">
      <section className="gap-5 md:flex md:items-start">
        {handleOk && <Avatar handle={parsed.handle} name={displayName || null} size={72} state="queued" roster={inRoster} className="max-md:mb-4" />}
        <div className="grid min-w-0 flex-1 gap-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div>
            <label htmlFor="inf-account" className="mb-1.5 block text-sm font-medium text-ink">
              Cont
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <select
                aria-label="Platformă"
                value={effectivePlatform}
                disabled={!!parsed.platform}
                onChange={(e) => setPlatform(e.target.value as Platform)}
                className={`${field} disabled:text-muted sm:w-36!`}
              >
                {PLATFORMS.map((p) => (
                  <option key={p} value={p}>
                    {PLATFORM_LABEL[p]}
                  </option>
                ))}
              </select>
              <input
                id="inf-account"
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                required
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="@handle sau link spre profil"
                className={field}
              />
            </div>
            {account.trim() && !handleOk && <p className="mt-1.5 text-sm text-ink">Handle-ul poate avea 2–40 de caractere: litere, cifre, punct, minus, underscore.</p>}
            {handleOk && parsed.platform && <p className="mt-1.5 text-xs text-muted">Platforma recunoscută din link.</p>}
          </div>
          <div>
            <label htmlFor="inf-name" className="mb-1.5 block text-sm font-medium text-ink">
              Nume afișat <span className="font-normal text-muted">(opțional)</span>
            </label>
            <input id="inf-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="cum apare în clipuri" className={field} />
          </div>
          <label className="flex min-h-11 items-center gap-3 text-sm text-ink md:min-h-0">
            <input type="checkbox" checked={inRoster} onChange={(e) => setInRoster(e.target.checked)} className="h-5 w-5 shrink-0 accent-cobalt" />
            <span>
              Face parte din roster <span className="text-muted">(alege echipa, nu se deduce din clipuri)</span>
            </span>
          </label>
        </div>
      </section>

      <div className="mt-8 grid gap-8 border-t border-line pt-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-12">
        {/* Căutarea în limbaj natural */}
        <section className="min-w-0">
          <h2 className="text-lg font-semibold text-ink md:text-2xl">Ce cauți la acest influencer?</h2>
          <p className="mt-1 max-w-[62ch] text-sm leading-relaxed text-muted">
            Scrie în cuvintele tale. Fiecare întrebare e căutată în toate clipurile, cu citate, apoi verificată la fiecare clip nou, cu alertă când apare.
          </p>

          <div className="mt-4 rounded-2xl bg-wash p-2 focus-within:outline-2 focus-within:outline-cobalt">
            <textarea
              ref={composer}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  addQuestions(draft);
                }
              }}
              rows={3}
              disabled={full}
              aria-label="Întrebare nouă"
              placeholder={full ? `Maxim ${MAX_QUESTIONS} întrebări.` : "De exemplu: Promovează băuturi alcoolice sau case de pariuri?"}
              className="w-full resize-none bg-transparent px-3 py-2 text-base leading-relaxed text-ink outline-none placeholder:text-muted"
            />
            <div className="flex items-center justify-between gap-3 pl-3">
              <span className="text-xs text-muted">Poți lipi un brief întreg, se împarte singur în întrebări.</span>
              <Button type="button" disabled={!draft.trim() || full} onClick={() => addQuestions(draft)}>
                Adaugă
              </Button>
            </div>
          </div>

          {/* pe telefon sugestiile curg pe orizontală, în banda lor */}
          <div className="-mx-4 mt-2 flex gap-x-5 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0">
            {SUGGESTIONS.filter((s) => !questions.includes(s)).map((s) => (
              <button
                key={s}
                type="button"
                disabled={full}
                onClick={() => addQuestions(s)}
                className="min-h-11 shrink-0 text-sm text-cobalt hover:underline disabled:opacity-40 md:min-h-8"
              >
                {s}
              </button>
            ))}
          </div>

          {questions.length > 0 && (
            <div className="mt-6">
              <h3 className="text-sm font-medium text-ink">
                Întrebările tale{" "}
                <span className="font-normal text-muted tabular-nums">
                  {questions.length} din {MAX_QUESTIONS}
                </span>
              </h3>
              <ul className="mt-1 divide-y divide-line">
                {questions.map((q, i) => {
                  const overlap = overlapOf(q);
                  return (
                    <li key={i} className="flex items-start gap-2 py-1.5">
                      <div className="min-w-0 flex-1">
                        <input
                          value={q}
                          onChange={(e) => setQuestions((qs) => qs.map((x, j) => (j === i ? e.target.value : x)))}
                          onBlur={() => setQuestions((qs) => qs.map((x) => x.trim()).filter(Boolean))}
                          aria-label={`Întrebarea ${i + 1}`}
                          className="h-11 w-full bg-transparent text-base text-ink"
                        />
                        {overlap && <p className="pb-1.5 text-xs text-muted">„{FLAG_META[overlap].short}” se caută oricum. Păstreaz-o dacă vrei ceva mai precis.</p>}
                      </div>
                      <button
                        type="button"
                        onClick={() => setQuestions((qs) => qs.filter((_, j) => j !== i))}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-wash hover:text-ink"
                        aria-label={`Scoate „${q}”`}
                      >
                        <CloseIcon width={18} height={18} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <p className="mt-4 max-w-[62ch] text-xs leading-relaxed text-muted">
            Căutăm doar ce apare în clipuri. Întrebările despre convingeri se reformulează, iar cele despre orientare, sănătate, etnie sau vârstă se refuză, cu motivul.
          </p>
        </section>

        {/* Ce se întâmplă oricum */}
        <aside className="space-y-8">
          {flags.length > 0 && (
            <section>
              <h2 className="text-base font-semibold text-ink">Se caută oricum</h2>
              <p className="mt-1 text-sm leading-relaxed text-muted">{flags.map((f) => f.label.toLowerCase()).join(", ")}.</p>
            </section>
          )}
          <section>
            <h2 className="text-base font-semibold text-ink">Ce urmează</h2>
            <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm text-muted marker:text-ink">
              <li>Contul intră în graf, imediat, ca nod în coadă.</li>
              <li>Clipurile se descarcă și se transcriu, cu tot cu cadre.</li>
              <li>Verificarea de fond răspunde la întrebările tale, cu clipurile-sursă.</li>
            </ol>
          </section>
        </aside>
      </div>

      <div className="mt-6 empty:hidden">
        <ErrorBox error={state.error} />
      </div>

      {result && (
        <div className="mt-6 border-t border-line pt-5 text-sm" role="status">
          <p className="max-w-[75ch] text-ink">
            <span className="font-medium">@{result.influencer.handle}</span> {result.created ? "a fost adăugat" : "exista deja și a fost actualizat"}. Întrebări urmărite: {result.trackedCriteria.length}.{" "}
            {result.declined.length === 1 ? "O întrebare nu a fost salvată:" : `${result.declined.length} întrebări nu au fost salvate:`}
          </p>
          <ul className="mt-2 divide-y divide-line">
            {result.declined.map((d) => (
              <li key={d.question} className="py-3">
                <p className="font-medium text-ink">„{d.question}”</p>
                <p className="text-muted">{d.reason}</p>
              </li>
            ))}
          </ul>
          <Link href={`/influencer/${result.influencer.id}`} className="inline-flex min-h-11 items-center font-medium text-cobalt hover:underline">
            Deschide pagina contului
          </Link>
        </div>
      )}

      {/* bara de trimitere rămâne vizibilă; pe telefon stă deasupra navigării de jos */}
      <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 border-t border-line bg-white md:bottom-0">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-4 py-2.5 md:px-6 md:py-3">
          <p className="min-w-0 truncate text-sm text-muted max-md:hidden">
            {handleOk ? (
              <>
                <span className="font-medium text-ink">@{parsed.handle}</span> pe {PLATFORM_LABEL[effectivePlatform]}: {flags.length} semnale standard
                {questions.length > 0 && ` și ${questions.length === 1 ? "o întrebare a ta" : `${questions.length} întrebări ale tale`}`}
              </>
            ) : (
              "Scrie contul ca să poți adăuga."
            )}
          </p>
          <Button type="submit" loading={state.fetching} disabled={!handleOk} className="min-w-0 max-md:w-full md:min-h-11 md:px-5">
            {handleOk ? <span className="truncate">Adaugă @{parsed.handle} și verifică</span> : "Scrie contul ca să adaugi"}
          </Button>
        </div>
      </div>
    </form>
  );
}
