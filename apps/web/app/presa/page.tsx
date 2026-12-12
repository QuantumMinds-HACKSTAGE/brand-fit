"use client";

// Presa: știrile din presa română despre creatori, din modulul news-ingestion. O știre preluată de mai multe
// publicații apare o singură dată. Nota de ton e tonul cuvintelor din jurul numelui, nu verdict și nu risc.

import Link from "next/link";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "urql";
import { CollectPressDocument, PressPageDocument, type PressPageQuery } from "@/gql/graphql";
import { Button, Card, ErrorBox, Loading, Pill } from "@/components/ui";
import { Avatar, SegmentBar } from "@/components/visual";
import { fmtDate, fmtDateTime } from "@/lib/format";

type Creator = PressPageQuery["press"][number];
type Story = Creator["stories"][number];

const TONE = {
  POSITIVE: { label: "ton pozitiv", one: "pozitiv", short: "pozitive", pill: "emerald", color: "#10b981" },
  NEUTRAL: { label: "ton neutru", one: "neutru", short: "neutre", pill: "slate", color: "#cbd5e1" },
  MIXED: { label: "ton mixt", one: "mixt", short: "mixte", pill: "amber", color: "#f59e0b" },
  NEGATIVE: { label: "ton negativ", one: "negativ", short: "negative", pill: "rose", color: "#f43f5e" },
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

/** Acordul numeralului: „1 articol”, „5 articole”, „20 de articole”. */
const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${n % 100 >= 20 || (n > 0 && n % 100 === 0) ? "de " : ""}${many}`);

const subjectStories = (c: Creator) => c.stories.filter((s) => s.isPrimarySubject);

function ToneNote({ c, large }: { c: Creator; large?: boolean }) {
  if (c.toneStatus === "SCORED" && c.toneNote != null)
    return (
      <span className={`font-display font-semibold tabular-nums text-ink ${large ? "text-4xl" : "text-lg"}`} title={c.nameConfirmed ? undefined : "Numele de presă nu a fost confirmat"}>
        {c.toneNote.toFixed(1)}
        {!c.nameConfirmed && <span className="text-amber-600">?</span>}
      </span>
    );
  return <span className="text-xs text-muted">{c.toneStatus === "INSUFFICIENT" ? "date insuficiente" : subjectStories(c).length ? "analiză în curs" : "indisponibil"}</span>;
}

export default function PressPage() {
  const [{ data, fetching, error }, reexecute] = useQuery({ query: PressPageDocument });
  const refresh = () => reexecute({ requestPolicy: "network-only" });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const creators = data?.press ?? [];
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

  return (
    <div className="mx-auto max-w-[1500px] space-y-6 p-6 lg:p-8">
      <header>
        <h1 className="text-4xl font-semibold tracking-tight text-ink">Presă</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Aparițiile în presa românească ale fiecărui creator monitorizat. Indicele de ton, exprimat pe o scară de la 1 la 10, reflectă caracterul general al relatărilor.
        </p>
      </header>

      <ErrorBox error={error} />
      {fetching && !data && <Loading />}
      {data && !creators.length && (
        <div className="rounded-2xl border border-dashed border-line bg-white/60 p-10 text-center text-sm text-muted">Nu au fost colectate articole de presă până în prezent.</div>
      )}

      {creators.length > 0 && (
        <>
          <section className="grid gap-4 sm:grid-cols-3">
            {[
              { label: "creatori cu apariții în presă", value: creators.filter((c) => c.stories.length).length },
              { label: "articole dedicate", value: totalStories },
              { label: "publicații sursă", value: outlets.size },
            ].map((k) => (
              <div key={k.label} className="rounded-2xl border border-line bg-white p-5">
                <p className="font-display text-4xl font-semibold tabular-nums text-ink">{k.value}</p>
                <p className="mt-1 text-sm text-muted">{k.label}</p>
              </div>
            ))}
          </section>

          <div className="grid gap-6 lg:grid-cols-[340px_minmax(0,1fr)]">
            <Card title="Creatori" className="self-start">
              <ul className="-mx-2 space-y-1">
                {creators.map((c) => (
                  <li key={c.id}>
                    <button
                      onClick={() => setSelectedId(c.id)}
                      className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition ${
                        c.id === selected?.id ? "bg-canvas ring-1 ring-line" : "hover:bg-canvas"
                      }`}
                    >
                      <Avatar handle={c.influencer?.handle ?? c.id} name={c.displayName} size={36} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink">{c.displayName}</span>
                        <span className="block text-xs text-muted">
                          {plural(subjectStories(c).length, "articol", "articole")} · {plural(c.stories.length - subjectStories(c).length, "mențiune", "mențiuni")}
                        </span>
                      </span>
                      <ToneNote c={c} />
                    </button>
                  </li>
                ))}
              </ul>
            </Card>

            {selected && <CreatorStories key={selected.id} c={selected} onCollect={refresh} />}
          </div>
        </>
      )}
    </div>
  );
}

function CreatorStories({ c, onCollect }: { c: Creator; onCollect: () => void }) {
  const subject = subjectStories(c);
  const passing = c.stories.filter((s) => !s.isPrimarySubject);
  const toneCounts = (Object.keys(TONE) as (keyof typeof TONE)[]).map((k) => ({
    key: k,
    value: subject.filter((s) => s.tone === k).length,
    color: TONE[k].color,
    label: subject.filter((s) => s.tone === k).length === 1 ? TONE[k].one : TONE[k].short,
  }));
  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-line bg-white p-5">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar handle={c.influencer?.handle ?? c.id} name={c.displayName} size={56} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-2xl font-semibold tracking-tight text-ink">{c.displayName}</h2>
            {c.influencer ? (
              <Link href={`/influencer/${c.influencer.id}`} className="text-sm text-cobalt hover:underline">
                @{c.influencer.handle} · consultați dosarul de conținut
              </Link>
            ) : (
              <p className="text-sm text-muted">Contul nu figurează în baza de date</p>
            )}
          </div>
          <div className="text-right">
            <ToneNote c={c} large />
            <p className="text-xs text-muted">indicele de ton în presă</p>
          </div>
        </div>
        <Collection c={c} onStarted={onCollect} />
        {subject.some((s) => s.tone) && (
          <div className="mt-4 border-t border-line pt-4">
            <p className="mb-2 text-xs text-muted">Distribuția tonului în articolele dedicate</p>
            <SegmentBar segments={toneCounts} />
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
              {toneCounts.map((t) => (
                <li key={t.key} className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ background: t.color }} />
                  <span className="tabular-nums text-ink">{t.value}</span> {t.label}
                </li>
              ))}
              {subject.some((s) => !s.tone) && <li>{plural(subject.filter((s) => !s.tone).length, "articol", "articole")} în curs de analiză</li>}
            </ul>
          </div>
        )}
      </section>

      {!c.nameConfirmed && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Numele de presă „{c.displayName}” nu a fost confirmat manual: acesta provine din profilul public sau a fost dedus din numele contului. Este posibil ca
          unele articole să se refere la o altă persoană cu același nume; se recomandă verificarea acestora înainte de utilizare.
        </p>
      )}

      <Card title={`Articole dedicate: ${c.displayName}`} actions={<span className="text-xs text-muted">{subject.length}</span>}>
        {subject.length ? (
          <ul className="divide-y divide-line">
            {subject.map((s) => (
              <StoryRow key={s.id} s={s} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">Nu există articole în care creatorul să fie subiectul principal.</p>
        )}
      </Card>

      {passing.length > 0 && (
        <Card>
          <details>
            <summary className="cursor-pointer text-sm font-medium text-ink">
              Mențiuni secundare ({passing.length})
            </summary>
            <ul className="mt-2 divide-y divide-line">
              {passing.map((s) => (
                <StoryRow key={s.id} s={s} />
              ))}
            </ul>
          </details>
        </Card>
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
    status = `Etapa curentă: ${(col.phase && PHASE[col.phase]) ?? "inițializare"}. ${plural(col.discovered, "articol verificat", "articole verificate")}, ${plural(col.stored, "articol nou salvat", "articole noi salvate")}.`;
  else if (col?.status === "DONE")
    status = `Colectare finalizată la ${fmtDateTime(col.finishedAt)}: ${plural(col.stored, "articol nou", "articole noi")} din ${plural(col.discovered, "rezultat verificat", "rezultate verificate")}.`;
  else status = "Caută articole publicate în ultimele 60 de zile în publicațiile monitorizate. Operațiunea poate dura câteva minute.";
  return (
    <div className="mt-4 border-t border-line pt-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" loading={running} disabled={running} onClick={start}>
          {running ? "Colectare în curs" : "Colectează articole noi"}
        </Button>
        <p className="min-w-0 flex-1 text-xs text-muted">{status}</p>
      </div>
      {col?.status === "FAILED" && <p className="mt-2 text-sm text-rose-700">Colectarea nu a putut fi finalizată. {col.error}</p>}
      <div className="mt-2 empty:hidden">
        <ErrorBox error={res.error} />
      </div>
    </div>
  );
}

function StoryRow({ s }: { s: Story }) {
  const [first, ...rest] = s.outlets;
  return (
    <li className="py-3">
      <a href={s.url} target="_blank" rel="noopener noreferrer" className="font-medium text-ink hover:text-cobalt hover:underline">
        {s.title}
      </a>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
        {first && (
          <span className="font-medium text-slate-700" title="Nivelul de încredere al publicației (1 = cel mai ridicat)">
            {first.name} <span className="font-normal text-muted">· nivelul {first.tier}</span>
          </span>
        )}
        {rest.length > 0 && <span title={rest.map((o) => o.name).join(", ")}>{rest.length === 1 ? "preluat de încă o publicație" : `preluat de încă ${plural(rest.length, "publicație", "publicații")}`}</span>}
        <span>{fmtDate(s.publishedAt)}</span>
        {s.tone && (
          <Pill tone={TONE[s.tone].pill}>
            {TONE[s.tone].label}
            {s.toneScore != null && s.tone !== "NEUTRAL" && <span className="ml-1 tabular-nums opacity-75">{fmtSigned(s.toneScore)}</span>}
          </Pill>
        )}
        {s.salience != null && (
          <span title="Ponderea numelui în conținutul articolului, calculată prin TF-IDF. Indicatorul nu confirmă identitatea persoanei.">
            relevanța numelui: {Math.round(s.salience * 100)}%
          </span>
        )}
      </div>
      {s.toneWords.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1" title="Termenii din proximitatea numelui care au determinat tonul">
          {s.toneWords.map((w) => (
            <span key={w} className={`rounded px-1.5 py-0.5 text-[11px] ${w.startsWith("-") ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>
              {w.startsWith("-") ? "−" : "+"}
              {w.slice(1)}
            </span>
          ))}
        </div>
      )}
      {s.excerpt && <p className="mt-1.5 line-clamp-2 text-sm text-slate-600">{s.excerpt}</p>}
    </li>
  );
}
