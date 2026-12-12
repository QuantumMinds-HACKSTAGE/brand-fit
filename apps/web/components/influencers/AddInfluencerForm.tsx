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
import { Avatar, FLAG_META, flagColor } from "../visual";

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

const field = "w-full rounded-xl border border-line bg-white px-3 py-2 text-sm outline-none focus:border-cobalt focus:ring-2 focus:ring-cobalt/20";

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
    <form onSubmit={submit} className="space-y-6 pb-28">
      {/* Contul */}
      <section className="rounded-2xl border border-line bg-white p-5">
        <div className="flex flex-wrap items-center gap-4">
          {handleOk ? (
            <Avatar handle={parsed.handle} name={displayName || null} size={56} state="queued" roster={inRoster} />
          ) : (
            <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border-2 border-dashed border-line text-2xl text-slate-300" aria-hidden>
              +
            </span>
          )}
          <div className="grid min-w-0 flex-1 gap-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto]">
            <div>
              <label htmlFor="inf-account" className="mb-1.5 block text-sm font-medium text-ink">
                Cont
              </label>
              <div className="flex gap-2">
                <select
                  aria-label="Platformă"
                  value={effectivePlatform}
                  disabled={!!parsed.platform}
                  onChange={(e) => setPlatform(e.target.value as Platform)}
                  className="rounded-xl border border-line bg-white px-2 py-2 text-sm disabled:bg-canvas disabled:text-muted"
                >
                  {PLATFORMS.map((p) => (
                    <option key={p} value={p}>
                      {PLATFORM_LABEL[p]}
                    </option>
                  ))}
                </select>
                <input id="inf-account" value={account} onChange={(e) => setAccount(e.target.value)} required placeholder="@handle sau link spre profil" className={field} autoFocus />
              </div>
              {account.trim() && !handleOk && <p className="mt-1 text-xs text-rose-700">Handle invalid: litere, cifre, punct, minus și underscore, 2–40 de caractere.</p>}
              {handleOk && parsed.platform && <p className="mt-1 text-xs text-muted">Platforma recunoscută din link.</p>}
            </div>
            <div>
              <label htmlFor="inf-name" className="mb-1.5 block text-sm font-medium text-ink">
                Nume afișat <span className="font-normal text-muted">(opțional)</span>
              </label>
              <input id="inf-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="cum apare în clipuri" className={field} />
            </div>
            <label className="flex items-center gap-2 self-end pb-2 text-sm text-ink" title="Rosterul îl alege echipa; procesarea nu îl deduce.">
              <input type="checkbox" checked={inRoster} onChange={(e) => setInRoster(e.target.checked)} className="h-4 w-4 accent-cobalt" />★ în roster
            </label>
          </div>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* Căutarea în limbaj natural */}
        <section className="rounded-2xl border-2 border-cobalt/25 bg-white p-6 shadow-lg shadow-cobalt/5">
          <h2 className="text-2xl font-semibold tracking-tight text-ink">Ce cauți la acest influencer?</h2>
          <p className="mt-1 max-w-[62ch] text-sm text-muted">
            Scrie în cuvintele tale. Fiecare întrebare e căutată în toate clipurile, cu citate, apoi verificată la fiecare clip nou, cu alertă când apare.
          </p>

          <div className="mt-4 rounded-2xl border border-line bg-canvas/60 p-2 focus-within:border-cobalt focus-within:ring-2 focus-within:ring-cobalt/20">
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
              rows={2}
              disabled={full}
              placeholder={full ? `Maxim ${MAX_QUESTIONS} întrebări.` : "De exemplu: Promovează băuturi alcoolice sau case de pariuri?"}
              className="w-full resize-none bg-transparent px-3 py-2 text-lg leading-snug text-ink outline-none placeholder:text-slate-400"
            />
            <div className="flex items-center justify-between gap-2 px-2 pb-1">
              <span className="text-xs text-muted">Enter adaugă întrebarea. Poți lipi un brief întreg: se împarte singur.</span>
              <Button type="button" variant="secondary" disabled={!draft.trim() || full} onClick={() => addQuestions(draft)}>
                Adaugă
              </Button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5">
            {SUGGESTIONS.filter((s) => !questions.includes(s)).map((s) => (
              <button
                key={s}
                type="button"
                disabled={full}
                onClick={() => {
                  addQuestions(s);
                  composer.current?.focus();
                }}
                className="rounded-full bg-canvas px-3 py-1 text-xs text-ink/80 hover:bg-cobalt/10 hover:text-cobalt disabled:opacity-40"
              >
                + {s}
              </button>
            ))}
          </div>

          <div className="mt-5">
            {questions.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">
                Nicio întrebare încă. Flag-urile standard din dreapta se caută oricum.
              </div>
            ) : (
              <>
                <h3 className="mb-2 text-sm font-medium text-ink">
                  Întrebările tale ({questions.length}/{MAX_QUESTIONS})
                </h3>
                <ul className="space-y-2">
                  {questions.map((q, i) => {
                    const overlap = overlapOf(q);
                    return (
                      <li key={i} className="group flex items-start gap-3 rounded-xl border border-line bg-white py-2 pr-2 pl-3" style={{ boxShadow: "inset 3px 0 0 #2e5bff" }}>
                        <div className="min-w-0 flex-1">
                          <input
                            value={q}
                            onChange={(e) => setQuestions((qs) => qs.map((x, j) => (j === i ? e.target.value : x)))}
                            onBlur={() => setQuestions((qs) => qs.map((x) => x.trim()).filter(Boolean))}
                            aria-label={`Întrebarea ${i + 1}`}
                            className="w-full bg-transparent text-[15px] text-ink outline-none"
                          />
                          {overlap && (
                            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
                              <span className="h-2 w-2 rounded-full" style={{ background: flagColor(overlap) }} />
                              Se suprapune cu flag-ul „{FLAG_META[overlap].short}”, care se caută oricum. Păstreaz-o dacă vrei ceva mai precis.
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setQuestions((qs) => qs.filter((_, j) => j !== i))}
                          className="rounded-full p-1 text-muted hover:bg-canvas hover:text-rose-600"
                          aria-label={`Scoate „${q}”`}
                        >
                          ✕
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>

          <p
            className="mt-4 text-xs text-muted"
            title="Nu deducem convingeri politice sau religioase, orientare sexuală, sănătate, etnie sau vârstă. Întrebările despre convingeri devin căutări de conținut, iar celelalte se refuză, cu motivul."
          >
            Căutăm doar ce apare în clipuri. Întrebările despre convingeri se reformulează, iar cele despre orientare, sănătate, etnie sau vârstă se refuză.
          </p>
        </section>

        {/* Ce se întâmplă oricum */}
        <aside className="space-y-4">
          <section className="rounded-2xl border border-line bg-white p-5">
            <h2 className="text-[17px] font-semibold tracking-tight text-ink">Se caută oricum</h2>
            <p className="mt-0.5 text-xs text-muted">Flag-urile standard ale verificării de fond.</p>
            <ul className="mt-3 grid grid-cols-2 gap-1.5">
              {flags.map((f) => (
                <li key={f.key} title={f.question} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-white" style={{ background: flagColor(f.key) }}>
                  {f.label}
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-2xl border border-line bg-white p-5">
            <h2 className="text-[17px] font-semibold tracking-tight text-ink">După ce apeși</h2>
            <ol className="mt-3 space-y-3 text-sm">
              {[
                ["Intră în graf", "imediat, ca nod „în coadă”"],
                ["Se descarcă clipurile", "și se transcriu, cu cadrele"],
                ["Verificarea de fond", "flag-urile și întrebările tale, descrise în limbaj natural, cu clipurile sursă"],
              ].map(([t, d], i) => (
                <li key={t} className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-cobalt/10 text-xs font-semibold text-cobalt">{i + 1}</span>
                  <span>
                    <span className="block font-medium text-ink">{t}</span>
                    <span className="block text-xs text-muted">{d}</span>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </aside>
      </div>

      <ErrorBox error={state.error} />

      {result && (
        <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm">
          <p className="text-ink">
            <span className="font-medium">@{result.influencer.handle}</span> {result.created ? "a fost adăugat" : "exista deja și a fost actualizat"}, cu{" "}
            {result.trackedCriteria.length} întrebări urmărite. {result.declined.length} {result.declined.length === 1 ? "întrebare nu a fost salvată" : "întrebări nu au fost salvate"}:
          </p>
          <ul className="space-y-1.5">
            {result.declined.map((d) => (
              <li key={d.question} className="rounded-xl bg-white px-3 py-2 ring-1 ring-inset ring-amber-200">
                <p className="font-medium text-ink">„{d.question}”</p>
                <p className="text-xs text-muted">{d.reason}</p>
              </li>
            ))}
          </ul>
          <Link href={`/influencer/${result.influencer.id}`} className="inline-block font-medium text-cobalt hover:underline">
            Deschide pagina contului
          </Link>
        </div>
      )}

      {/* bara de trimitere rămâne vizibilă */}
      <div className="fixed right-0 bottom-0 left-80 z-20 border-t border-line bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-6 py-3">
          <p className="text-sm text-muted">
            {handleOk ? (
              <>
                <span className="font-medium text-ink">@{parsed.handle}</span> pe {PLATFORM_LABEL[effectivePlatform]}: {flags.length} flag-uri standard
                {questions.length > 0 && `, ${questions.length} ${questions.length === 1 ? "întrebare" : "întrebări"} ale tale`}
              </>
            ) : (
              "Scrie contul ca să poți adăuga."
            )}
          </p>
          <Button type="submit" loading={state.fetching} disabled={!handleOk} className="px-5 py-2.5 text-[15px]">
            Adaugă în graf și verifică
          </Button>
        </div>
      </div>
    </form>
  );
}
