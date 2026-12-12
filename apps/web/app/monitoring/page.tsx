"use client";

import Link from "next/link";
import { Fragment, useEffect, useState } from "react";
import { useMutation, useQuery } from "urql";
import { CreatorSearchDocument, MonitoringPageDocument, MonitoringRunReportDocument, RunMonitoringDocument } from "@/gql/graphql";
import { useActivity, useRefetchOnActivity } from "@/components/activity/ActivityContext";
import { plural } from "@/components/dossier/parts";
import { ArrowIcon } from "@/components/icons";
import { Button, ErrorBox, Loading, ScoreBar } from "@/components/ui";
import { Avatar } from "@/components/visual";
import { STATUS_LABEL, TRIGGER_LABEL, fmtDateTime } from "@/lib/format";

type Person = { id: string; handle: string; displayName?: string | null };

export default function MonitoringPage() {
  const [{ data, fetching, error }, refetch] = useQuery({ query: MonitoringPageDocument });
  useRefetchOnActivity(refetch);
  const [{ data: people }] = useQuery({ query: CreatorSearchDocument });
  const { run } = useActivity();
  const [starting, start] = useMutation(RunMonitoringDocument);
  const [selected, setSelected] = useState<string | null>(null);
  const [folded, setFolded] = useState(false);

  const runs = data?.monitoringRuns ?? [];
  const current = selected ?? runs.find((r) => r.status !== "RUNNING")?.id ?? null;
  useEffect(() => {
    // după o rulare nouă terminată, arată raportul ei
    if (run?.status === "DONE") setSelected(run.id);
  }, [run?.status, run?.id]);

  const [{ data: report, fetching: reportLoading, error: reportError }, refetchReport] = useQuery({
    query: MonitoringRunReportDocument,
    variables: { id: current ?? "" },
    pause: !current,
  });
  useRefetchOnActivity((o) => current && refetchReport(o));

  const running = run?.status === "RUNNING";
  const busy = running || runs.some((r) => r.status === "RUNNING");
  const accounts: Person[] = people?.influencers ?? [];
  const byHandle = new Map(accounts.map((p) => [p.handle.toLowerCase(), p]));

  const reportBody =
    reportLoading && !report ? (
      <Loading />
    ) : reportError ? (
      <ErrorBox error={reportError} />
    ) : report?.monitoringRun?.reportMd ? (
      <Report source={report.monitoringRun.reportMd} people={byHandle} />
    ) : (
      <p className="text-sm text-muted">Raportul se scrie la finalul rulării.</p>
    );

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 md:px-6 md:py-8">
      <header className="gap-8 md:flex md:items-start md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-ink md:text-[32px] md:leading-tight">Monitorizare</h1>
          <p className="mt-1 max-w-[65ch] text-sm leading-relaxed text-muted">
            În fiecare luni la 06:00 și oricând o pornești tu. Verificăm conturile, citim clipurile noi și recalculăm dosarele, graful și scorurile campaniilor active.
          </p>
        </div>
        <Button onClick={() => start({})} loading={starting.fetching} disabled={busy} className="mt-4 shrink-0 max-md:w-full md:mt-0">
          {busy ? "Monitorizare în curs" : "Rulează acum"}
        </Button>
      </header>

      <div className="mt-4 empty:hidden">
        <ErrorBox error={starting.error ?? error} />
      </div>

      {running && (
        <div className="mt-6" role="status">
          <ScoreBar value={run.total ? run.checked / run.total : 0} color="#2f5bea" />
          <p className="mt-2 text-sm text-muted tabular-nums">
            {run.checked} din {run.total} conturi verificate, {plural(run.newVideos, "clip nou", "clipuri noi")}, {plural(run.alertsCreated, "alertă", "alerte")}
          </p>
        </div>
      )}

      {accounts.length > 0 && (
        <section className="mt-8 border-t border-line pt-5">
          <h2 className="text-lg font-semibold text-ink">{plural(accounts.length, "cont urmărit", "conturi urmărite")}</h2>
          {/* pe telefon, o bandă care curge pe orizontală */}
          <ul className="-mx-4 mt-3 flex gap-3 overflow-x-auto px-4 py-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0">
            {accounts.map((p) => (
              <li key={p.id} className="shrink-0">
                <Link href={`/influencer/${p.id}`} title={`@${p.handle}`} aria-label={`@${p.handle}`} className="block rounded-full hover:opacity-80">
                  <Avatar handle={p.handle} name={p.displayName} size={48} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-8 border-t border-line pt-5 lg:grid lg:grid-cols-[340px_minmax(0,1fr)] lg:gap-10">
        <section>
          <h2 className="text-lg font-semibold text-ink">Rulări</h2>
          {fetching && !data && <Loading />}
          {data && !runs.length && <p className="mt-2 text-sm text-muted">Nicio rulare încă. Raportul primei rulări apare aici.</p>}
          <ul className="mt-2 divide-y divide-line">
            {runs.map((r) => {
              const on = current === r.id;
              const open = on && !folded;
              const errors = (r.errors as unknown[]).length;
              return (
                <li key={r.id}>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => {
                      // pe telefon rândul se și închide; pe desktop raportul rămâne vizibil în dreapta
                      setFolded(on ? !folded : false);
                      setSelected(r.id);
                    }}
                    className={`flex min-h-16 w-full items-center gap-3 py-3 text-left lg:-mx-3 lg:w-[calc(100%+1.5rem)] lg:rounded-xl lg:px-3 ${on ? "lg:bg-wash" : "lg:hover:bg-wash"}`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline gap-x-2 text-sm">
                        <span className="font-medium text-ink">{fmtDateTime(r.startedAt)}</span>
                        {r.status !== "DONE" && <span className="text-muted">{STATUS_LABEL[r.status]}</span>}
                      </span>
                      <span className="block text-xs text-muted">{TRIGGER_LABEL[r.trigger]}</span>
                      <span className="block text-xs text-muted tabular-nums">
                        {plural(r.accountsChecked, "cont", "conturi")}, {plural(r.newVideos, "clip nou", "clipuri noi")}, {plural(r.alertsCreated, "alertă", "alerte")}
                        {errors > 0 && `, ${plural(errors, "eroare", "erori")}`}
                      </span>
                    </span>
                    <ArrowIcon className={`shrink-0 text-muted transition-transform lg:rotate-0 ${open ? "-rotate-90" : "rotate-90"}`} />
                  </button>
                  {open && <div className="pb-5 lg:hidden">{reportBody}</div>}
                </li>
              );
            })}
          </ul>
        </section>

        {current && (
          <section className="hidden lg:block">
            <h2 className="text-lg font-semibold text-ink">Raport</h2>
            <div className="mt-3">{reportBody}</div>
          </section>
        )}
      </div>
    </div>
  );
}

/** Raportul e markdown simplu (titluri, liste, **bold**). Conturile numite în el apar cu poza lor. */
function Report({ source, people }: { source: string; people: Map<string, Person> }) {
  const inline = (text: string) =>
    text.split(/(\*\*[^*]+\*\*|@[\w.]*\w)/g).map((part, i) => {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={i} className="font-semibold text-ink">{part.slice(2, -2)}</strong>;
      const p = part.startsWith("@") ? people.get(part.slice(1).toLowerCase()) : undefined;
      if (!p) return <Fragment key={i}>{part}</Fragment>;
      return (
        <Link key={i} href={`/influencer/${p.id}`} className="inline-flex items-center gap-1.5 align-middle font-medium text-ink hover:text-cobalt">
          <Avatar handle={p.handle} name={p.displayName} size={24} />@{p.handle}
        </Link>
      );
    });
  return (
    <div className="max-w-[75ch] space-y-3 text-sm leading-relaxed text-ink/80 [overflow-wrap:anywhere]">
      {source
        .trim()
        .split(/\n{2,}/)
        .map((block, i) => {
          const lines = block.split("\n");
          if (lines.every((l) => /^\s*[-*] /.test(l)))
            return (
              <ul key={i} className="divide-y divide-line">
                {lines.map((l, j) => (
                  <li key={j} className="py-2">
                    {inline(l.replace(/^\s*[-*] /, ""))}
                  </li>
                ))}
              </ul>
            );
          const h = /^(#{1,3}) (.*)$/.exec(block);
          if (h && lines.length === 1)
            return (
              <h3 key={i} className={`font-semibold text-ink ${h[1].length === 1 ? "text-lg" : "pt-2 text-base"}`}>
                {inline(h[2])}
              </h3>
            );
          return <p key={i}>{inline(block)}</p>;
        })}
    </div>
  );
}
