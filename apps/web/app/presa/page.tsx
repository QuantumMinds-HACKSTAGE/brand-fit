"use client";

// Presa: știrile din presa română despre creatori, din modulul news-ingestion. O știre preluată de mai multe
// publicații apare o singură dată. Nota de ton e tonul cuvintelor din jurul numelui, nu verdict și nu risc.

import Link from "next/link";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "urql";
import { CollectPressDocument, PressPageDocument, type PressPageQuery } from "@/gql/graphql";
import { plural } from "@/components/dossier/parts";
import { ArrowIcon } from "@/components/icons";
import { Button, ErrorBox, Hint, Loading } from "@/components/ui";
import { Avatar, SegmentBar } from "@/components/visual";
import { fmtDate, fmtDateTime } from "@/lib/format";

type Creator = PressPageQuery["press"][number];
type Story = Creator["stories"][number];

// fără roșu: tonul unui articol nu e un semnal confirmat despre om
const TONE = {
  POSITIVE: { label: "ton pozitiv", one: "pozitiv", short: "pozitive", color: "#2f5bea" },
  NEUTRAL: { label: "ton neutru", one: "neutru", short: "neutre", color: "#d5d9e2" },
  MIXED: { label: "ton mixt", one: "mixt", short: "mixte", color: "#8b90a0" },
  NEGATIVE: { label: "ton negativ", one: "negativ", short: "negative", color: "#15171c" },
} as const;

// etapele căutării live din news-ingestion (GET /api/search), plus reconstruirea analizei de ton
const PHASE: Record<string, string> = {
  archive: "parcurgerea arhivelor publicațiilor",
  "site search": "căutarea pe site-urile publicațiilor",
  search: "interogarea fluxurilor de căutare",
  feeds: "verificarea fluxurilor RSS",
  signals: "actualizarea analizei de ton",
};

const fmtSigned = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}`;

const subjectStories = (c: Creator) => c.stories.filter((s) => s.isPrimarySubject);

const TONE_HINT = "Nota arată tonul cuvintelor din jurul numelui, de la 1 la 10, unde 5.5 e neutru. Nu e un verdict despre om și nu intră în scor. Sub 3 articole nu dăm notă.";

function ToneNote({ c, large }: { c: Creator; large?: boolean }) {
  if (c.toneStatus === "SCORED" && c.toneNote != null)
    return (
      <span className={`font-semibold text-ink tabular-nums ${large ? "text-[32px] leading-none" : "text-base"}`}>
        {c.toneNote.toFixed(1)}
        {!c.nameConfirmed && <span className="text-check">?</span>}
      </span>
    );
  return <span className="text-xs text-muted">{c.toneStatus === "INSUFFICIENT" ? "prea puține" : subjectStories(c).length ? "în analiză" : ""}</span>;
}

/** Poza există doar pentru conturile urmărite; ceilalți (de exemplu politicienii din presă) au inițialele. */
function CreatorPhoto({ c, size }: { c: Creator; size: number }) {
  return <Avatar handle={c.influencer?.handle ?? c.id} name={c.displayName} size={size} state={c.influencer ? "analyzed" : "external"} />;
}

const counts = (c: Creator) => {
  const n = subjectStories(c).length;
  const m = c.stories.length - n;
  return `${plural(n, "articol", "articole")}${m ? `, ${plural(m, "mențiune", "mențiuni")}` : ""}`;
};

export default function PressPage() {
  const [{ data, fetching, error }, reexecute] = useQuery({ query: PressPageDocument });
  const refresh = () => reexecute({ requestPolicy: "network-only" });
  // null pe telefon = lista; pe desktop, primul creator e deschis din start
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const creators = data?.press ?? [];
  const withStories = creators.filter((c) => c.stories.length);
  const without = creators.filter((c) => !c.stories.length);
  const selected = creators.find((c) => c.id === selectedId) ?? creators[0];
  const totalStories = creators.reduce((n, c) => n + subjectStories(c).length, 0);
  const outlets = new Set(creators.flatMap((c) => c.stories.flatMap((s) => s.outlets.map((o) => o.id))));

  // cât timp rulează o colectare, pagina cere progresul la fiecare 2 secunde
  const collecting = creators.some((c) => c.collection?.status === "RUNNING");
  useEffect(() => {
    if (!collecting) return;
    const t = setInterval(() => reexecute({ requestPolicy: "network-only" }), 2000);
    return () => clearInterval(t);
  }, [collecting, reexecute]);

  const select = (id: string | null) => {
    setSelectedId(id);
    window.scrollTo({ top: 0 });
  };

  const row = (c: Creator) => (
    <li key={c.id}>
      <button
        type="button"
        onClick={() => select(c.id)}
        aria-current={c.id === selected?.id || undefined}
        className={`flex min-h-16 w-full items-center gap-3 py-2 text-left lg:rounded-xl lg:px-3 ${c.id === selected?.id ? "lg:bg-wash" : "lg:hover:bg-wash"}`}
      >
        <CreatorPhoto c={c} size={44} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-ink">{c.displayName}</span>
          <span className="block text-xs text-muted">{c.stories.length ? counts(c) : "niciun articol"}</span>
        </span>
        <ToneNote c={c} />
        <ArrowIcon className="shrink-0 text-muted lg:hidden" />
      </button>
    </li>
  );

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 md:px-6 md:py-8">
      <header className={selectedId ? "max-lg:hidden" : ""}>
        <h1 className="text-2xl font-semibold text-ink md:text-[32px] md:leading-tight">Presă</h1>
        <p className="mt-1 max-w-[65ch] text-sm leading-relaxed text-muted">
          {creators.length > 0
            ? `${plural(totalStories, "articol", "articole")} despre ${plural(withStories.length, "persoană", "persoane")}, din ${plural(outlets.size, "publicație", "publicații")}. Arătăm titlul, un extras și linkul spre sursă.`
            : "Ce scrie presa din România despre creatorii urmăriți."}
        </p>
      </header>

      <div className="mt-4 empty:hidden">
        <ErrorBox error={error} />
      </div>
      {fetching && !data && <Loading label="Se adună articolele, poate dura câteva secunde…" />}
      {data && !creators.length && (
        <p className="mt-8 max-w-[65ch] border-t border-line pt-5 text-sm leading-relaxed text-muted">Nu am adunat încă articole. Lipsa lor nu spune nimic despre un creator, doar că nu am căutat.</p>
      )}

      {creators.length > 0 && (
        <div className="mt-6 lg:grid lg:grid-cols-[340px_minmax(0,1fr)] lg:gap-10">
          <section className={selectedId ? "max-lg:hidden" : ""}>
            <p className="flex items-center justify-end gap-1.5 border-b border-line pb-2 text-xs text-muted lg:px-3">
              tonul articolelor <Hint text={TONE_HINT} />
            </p>
            <ul className="divide-y divide-line lg:mt-2 lg:divide-y-0">{withStories.map(row)}</ul>
            {without.length > 0 && (
              <details className="group border-t border-line pt-2 lg:mt-2" open={!withStories.length || undefined}>
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between text-sm font-medium text-ink lg:px-3 [&::-webkit-details-marker]:hidden">
                  Fără articole găsite ({without.length})
                  <ArrowIcon className="rotate-90 text-muted group-open:-rotate-90" />
                </summary>
                <ul className="divide-y divide-line lg:divide-y-0">{without.map(row)}</ul>
              </details>
            )}
          </section>

          {selected && (
            <div className={selectedId ? "" : "max-lg:hidden"}>
              <button type="button" onClick={() => select(null)} className="-mt-3 mb-2 flex min-h-11 items-center gap-1 text-sm font-medium text-cobalt lg:hidden">
                <ArrowIcon width={18} height={18} className="rotate-180" /> Toți creatorii
              </button>
              <CreatorStories key={selected.id} c={selected} onCollect={refresh} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const PAGE = 20;

function StoryList({ stories }: { stories: Story[] }) {
  const [shown, setShown] = useState(PAGE);
  const left = stories.length - shown;
  return (
    <>
      <ul className="divide-y divide-line">
        {stories.slice(0, shown).map((s) => (
          <StoryRow key={s.id} s={s} />
        ))}
      </ul>
      {left > 0 && (
        <Button variant="secondary" onClick={() => setShown(shown + PAGE)} className="mt-3 max-md:w-full">
          Arată încă {Math.min(PAGE, left)} din {left}
        </Button>
      )}
    </>
  );
}

function CreatorStories({ c, onCollect }: { c: Creator; onCollect: () => void }) {
  const subject = subjectStories(c);
  const passing = c.stories.filter((s) => !s.isPrimarySubject);
  const toneCounts = (Object.keys(TONE) as (keyof typeof TONE)[]).map((k) => {
    const value = subject.filter((s) => s.tone === k).length;
    return { key: k, value, color: TONE[k].color, label: value === 1 ? TONE[k].one : TONE[k].short };
  });
  const untoned = subject.filter((s) => !s.tone).length;
  return (
    <div>
      <header className="flex items-center gap-4">
        <CreatorPhoto c={c} size={72} />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold text-ink md:text-2xl">{c.displayName}</h2>
          {c.influencer ? (
            <Link href={`/influencer/${c.influencer.id}`} className="inline-flex min-h-11 items-center text-sm text-cobalt hover:underline md:min-h-0">
              @{c.influencer.handle}, vezi profilul
            </Link>
          ) : (
            <p className="text-sm text-muted">Nu e printre conturile urmărite</p>
          )}
        </div>
        {(c.toneStatus !== "NONE" || subject.length > 0) && (
          <div className="shrink-0 text-right">
            <ToneNote c={c} large />
            <p className="mt-1 flex items-center justify-end gap-1.5 text-xs text-muted">
              ton, din 10 <Hint text={TONE_HINT} />
            </p>
          </div>
        )}
      </header>

      {!c.nameConfirmed && c.stories.length > 0 && (
        <p className="mt-4 max-w-[75ch] text-sm leading-relaxed text-check">
          Numele „{c.displayName}” vine din profilul public și nu e confirmat. Unele articole pot fi despre altcineva cu același nume: verifică-le înainte să le folosești.
        </p>
      )}

      {subject.some((s) => s.tone) && (
        <div className="mt-5">
          <SegmentBar segments={toneCounts} height={8} />
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            {toneCounts
              .filter((t) => t.value)
              .map((t) => (
                <li key={t.key} className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ background: t.color }} aria-hidden />
                  <span className="text-ink tabular-nums">{t.value}</span> {t.label}
                </li>
              ))}
            {untoned > 0 && <li>{plural(untoned, "articol", "articole")} în analiză</li>}
          </ul>
        </div>
      )}

      <Collection c={c} onStarted={onCollect} />

      <section className="mt-6 border-t border-line pt-5">
        <h3 className="text-lg font-semibold text-ink">
          Articole despre {c.displayName} <span className="font-normal text-muted tabular-nums">{subject.length}</span>
        </h3>
        {subject.length ? <StoryList stories={subject} /> : <p className="mt-2 text-sm text-muted">Niciun articol în care să fie subiectul principal. Asta nu înseamnă că nu există, doar că nu l-am găsit.</p>}
      </section>

      {passing.length > 0 && (
        <details className="group mt-6 border-t border-line pt-3">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between text-lg font-semibold text-ink [&::-webkit-details-marker]:hidden">
            <span>
              Doar menționat <span className="font-normal text-muted tabular-nums">{passing.length}</span>
            </span>
            <ArrowIcon className="rotate-90 text-muted group-open:-rotate-90" />
          </summary>
          <StoryList stories={passing} />
        </details>
      )}
    </div>
  );
}

function Collection({ c, onStarted }: { c: Creator; onStarted: () => void }) {
  const [res, collect] = useMutation(CollectPressDocument);
  const col = c.collection;
  const running = res.fetching || col?.status === "RUNNING";
  const start = async () => {
    await collect({ creatorId: c.id });
    onStarted();
  };
  let status: string;
  if (col?.status === "RUNNING")
    status = `Acum: ${(col.phase && PHASE[col.phase]) ?? "pornire"}. ${plural(col.discovered, "articol verificat", "articole verificate")}, ${plural(col.stored, "articol nou salvat", "articole noi salvate")}.`;
  else if (col?.status === "DONE")
    status = `Ultima căutare, ${fmtDateTime(col.finishedAt)}: ${plural(col.stored, "articol nou", "articole noi")} din ${plural(col.discovered, "rezultat verificat", "rezultate verificate")}.`;
  else status = "Caută în publicații articole din ultimele 60 de zile. Poate dura câteva minute.";
  return (
    <div className="mt-5">
      <div className="md:flex md:items-center md:gap-4">
        <Button variant="secondary" loading={running} disabled={running} onClick={start} className="max-md:w-full">
          {running ? "Se caută articole" : "Caută articole noi"}
        </Button>
        <p className="mt-2 min-w-0 flex-1 text-xs leading-relaxed text-muted md:mt-0" role="status">
          {status}
        </p>
      </div>
      {col?.status === "FAILED" && <p className="mt-2 text-sm text-ink">Căutarea s-a oprit înainte de final. {col.error}</p>}
      <div className="mt-2 empty:hidden">
        <ErrorBox error={res.error} />
      </div>
    </div>
  );
}

function StoryRow({ s }: { s: Story }) {
  const [first, ...rest] = s.outlets;
  return (
    <li className="py-4">
      <p className="flex flex-wrap gap-x-2 text-xs text-muted">
        {first && <span className="font-medium text-ink">{first.name}</span>}
        <span>{fmtDate(s.publishedAt)}</span>
        {first && <span>nivel de încredere {first.tier} (1 e cel mai bun)</span>}
      </p>
      <a href={s.url} target="_blank" rel="noopener noreferrer" className="mt-1 block max-w-[75ch] text-base leading-snug font-medium text-ink [overflow-wrap:anywhere] hover:text-cobalt">
        {s.title}
      </a>
      {s.excerpt && <p className="mt-1 line-clamp-3 max-w-[75ch] text-sm leading-relaxed text-muted [overflow-wrap:anywhere] md:line-clamp-2">{s.excerpt}</p>}
      <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
        {s.tone && (
          <span className="text-ink">
            {TONE[s.tone].label}
            {s.toneScore != null && s.tone !== "NEUTRAL" && <span className="tabular-nums"> {fmtSigned(s.toneScore)}</span>}
          </span>
        )}
        {s.toneWords.length > 0 && <span>după cuvintele: {s.toneWords.map((w) => `${w.startsWith("-") ? "−" : "+"}${w.slice(1)}`).join(", ")}</span>}
        {s.salience != null && <span>numele cântărește {Math.round(s.salience * 100)}% din text</span>}
        {rest.length > 0 && <span>preluat și de {rest.length <= 3 ? rest.map((o) => o.name).join(", ") : plural(rest.length, "publicație", "publicații")}</span>}
      </p>
    </li>
  );
}
