"use client";

// „Adaugă influencer” are două efecte (02, „Adăugarea unui influencer”; 04, „Verificarea de fond”):
// contul apare imediat în graf (nod „în coadă”) și primește o verificare de fond: semnalele standard plus
// întrebările din brief-ul de urmărire, căutate în clipuri și descrise în limbaj natural. Fără legătură cu campaniile.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "urql";
import { AddInfluencerDocument, BackgroundFlagsDocument, type AddInfluencerMutation, type Platform } from "@/gql/graphql";
import { PLATFORM_LABEL, parseAccount, splitBrief } from "@/lib/format";
import { Button, ErrorBox, Hint } from "../ui";

const PLATFORMS: Platform[] = ["TIKTOK", "INSTAGRAM", "YOUTUBE"];

const BRIEF_PLACEHOLDER = `De exemplu:
Promovează băuturi alcoolice sau case de pariuri?
Apare des cu alți creatori din roster?
Cum vorbește despre brandurile concurente?
Folosește piese Global Records?`;

const label = "mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500";
const field = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-200";

export function AddInfluencerForm({ onAdded }: { onAdded?: () => void }) {
  const router = useRouter();
  const [account, setAccount] = useState("");
  const [platform, setPlatform] = useState<Platform>("TIKTOK");
  const [displayName, setDisplayName] = useState("");
  const [inRoster, setInRoster] = useState(false);
  const [brief, setBrief] = useState("");
  const [dropped, setDropped] = useState<Set<string>>(new Set());
  const [state, add] = useMutation(AddInfluencerDocument);
  const [{ data: flagsData }] = useQuery({ query: BackgroundFlagsDocument });
  const flags = flagsData?.backgroundFlags ?? [];
  const [result, setResult] = useState<AddInfluencerMutation["addInfluencer"] | null>(null);

  const parsed = parseAccount(account);
  const effectivePlatform = parsed.platform ?? platform;
  const handleOk = /^[a-z0-9._-]{2,40}$/.test(parsed.handle);
  const questions = useMemo(() => splitBrief(brief), [brief]);
  const kept = questions.filter((q) => !dropped.has(q));

  const reset = () => {
    setAccount("");
    setDisplayName("");
    setInRoster(false);
    setBrief("");
    setDropped(new Set());
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!handleOk) return;
    const res = await add({
      input: {
        platform: effectivePlatform,
        handle: parsed.handle,
        displayName: displayName.trim() || null,
        inRoster,
        watchBrief: brief.trim() || null,
        questions: kept,
      },
    });
    const r = res.data?.addInfluencer;
    if (!r) return;
    onAdded?.();
    reset();
    // fără întrebări refuzate, mergem direct la pagina contului; altfel omul trebuie să vadă motivele
    if (!r.declined.length) router.push(`/influencer/${r.influencer.id}`);
    else setResult(r);
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <ol className="space-y-1 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-600">
        <li>
          <span className="font-semibold text-slate-800">1. Graf.</span> Contul apare imediat ca nod „în coadă”; legăturile cu ceilalți se completează
          pe măsură ce clipurile sunt procesate.
        </li>
        <li>
          <span className="font-semibold text-slate-800">2. Verificare de fond.</span> Se caută în clipuri semnalele standard și întrebările din „Ce urmărim”,
          iar rezultatul e descris în limbaj natural, cu clipurile sursă. Nu ține de nicio campanie.
        </li>
      </ol>

      <div>
        <label htmlFor="inf-account" className={label}>
          Cont
          <Hint text="Handle-ul (cu sau fără @) sau link-ul profilului. Din link se recunoaște și platforma." />
        </label>
        <div className="flex gap-2">
          <select
            aria-label="Platformă"
            value={effectivePlatform}
            disabled={!!parsed.platform}
            onChange={(e) => setPlatform(e.target.value as Platform)}
            className="rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm disabled:bg-slate-50 disabled:text-slate-500"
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
            placeholder="@handle sau link spre profil"
            className={field}
          />
        </div>
        {account.trim() && (
          <p className={`mt-1 text-xs ${handleOk ? "text-slate-500" : "text-rose-700"}`}>
            {handleOk ? (
              <>
                Se adaugă <span className="font-medium text-slate-800">@{parsed.handle}</span> pe {PLATFORM_LABEL[effectivePlatform]}
                {parsed.platform && " (platforma din link)"}.
              </>
            ) : (
              "Handle invalid: doar litere, cifre, punct, minus și underscore, 2–40 de caractere."
            )}
          </p>
        )}
      </div>

      <div className="grid grid-cols-[1fr_auto] items-end gap-3">
        <div>
          <label htmlFor="inf-name" className={label}>
            Nume afișat <span className="font-normal normal-case text-slate-400">(opțional)</span>
          </label>
          <input id="inf-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="cum apare în clipuri" className={field} />
        </div>
        <label className="flex items-center gap-1.5 pb-2 text-sm text-slate-700" title="Rosterul îl alege echipa; procesarea nu îl deduce.">
          <input type="checkbox" checked={inRoster} onChange={(e) => setInRoster(e.target.checked)} />
          în roster
        </label>
      </div>

      <div>
        <label htmlFor="inf-brief" className={label}>
          Ce urmărim
          <Hint text="Brief-ul de urmărire: ce vrea echipa să afle despre acest cont. Fiecare întrebare devine un criteriu urmărit, verificat la fiecare clip nou, cu alertă când se potrivește." />
        </label>
        <textarea
          id="inf-brief"
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          rows={6}
          placeholder={BRIEF_PLACEHOLDER}
          className={`${field} leading-relaxed`}
        />
        <p className="mt-1 text-xs text-slate-500">
          Câte o întrebare pe rând. Întrebările despre convingeri se reformulează în căutări de conținut, iar cele despre orientare, sănătate, etnie sau vârstă se refuză.
        </p>
      </div>

      {flags.length > 0 && (
        <div>
          <h3 className={label}>
            Semnale verificate mereu
            <Hint text="Lista standard a verificării de fond (04). Se caută la orice cont adăugat, indiferent de brief." />
          </h3>
          <ul className="flex flex-wrap gap-1">
            {flags.map((f) => (
              <li key={f.key} title={f.question} className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-xs text-slate-600">
                {f.label}
              </li>
            ))}
          </ul>
        </div>
      )}

      {questions.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Întrebări din brief, adăugate la verificare ({kept.length} din {questions.length})
          </h3>
          <ol className="space-y-1">
            {questions.map((q, i) => {
              const off = dropped.has(q);
              return (
                <li key={q} className="flex items-start gap-2 text-sm">
                  <span className="w-4 shrink-0 text-right text-xs tabular-nums text-slate-400">{i + 1}.</span>
                  <span className={`min-w-0 flex-1 ${off ? "text-slate-400 line-through" : "text-slate-800"}`}>{q}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setDropped((d) => {
                        const n = new Set(d);
                        if (off) n.delete(q);
                        else n.add(q);
                        return n;
                      })
                    }
                    className="shrink-0 text-xs text-slate-500 hover:text-slate-900"
                  >
                    {off ? "păstrează" : "scoate"}
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="mt-2 text-xs text-slate-500">Brief-ul complet se păstrează pe pagina contului, ca referință.</p>
        </div>
      )}

      <ErrorBox error={state.error} />

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" loading={state.fetching} disabled={!handleOk}>
          Adaugă în graf și verifică
        </Button>
        <span className="text-xs text-slate-500">Clipurile se descarcă și se procesează în fundal; verificarea și dosarul apar după procesare.</span>
      </div>

      {result && (
        <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
          <p className="text-slate-800">
            <span className="font-medium">@{result.influencer.handle}</span> {result.created ? "a fost adăugat" : "exista deja și a fost actualizat"}, cu{" "}
            {result.trackedCriteria.length} criterii urmărite. {result.declined.length} {result.declined.length === 1 ? "întrebare nu a fost salvată" : "întrebări nu au fost salvate"}:
          </p>
          <ul className="space-y-1.5">
            {result.declined.map((d) => (
              <li key={d.question} className="rounded-md bg-white px-2.5 py-1.5 ring-1 ring-inset ring-amber-200">
                <p className="font-medium text-slate-900">„{d.question}”</p>
                <p className="text-xs text-slate-600">{d.reason}</p>
              </li>
            ))}
          </ul>
          <Link href={`/influencer/${result.influencer.id}`} className="inline-block font-medium text-sky-700 hover:underline">
            Deschide pagina contului →
          </Link>
        </div>
      )}
    </form>
  );
}
