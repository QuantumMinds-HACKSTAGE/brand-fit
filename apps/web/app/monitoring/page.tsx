"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "urql";
import { MonitoringPageDocument, MonitoringRunReportDocument, RunMonitoringDocument } from "@/gql/graphql";
import { useActivity, useRefetchOnActivity } from "@/components/activity/ActivityContext";
import { Button, Card, ErrorBox, Loading, Pill } from "@/components/ui";
import { Markdown } from "@/lib/markdown";
import { STATUS_LABEL, TRIGGER_LABEL, fmtDateTime } from "@/lib/format";

export default function MonitoringPage() {
  const [{ data, fetching, error }, refetch] = useQuery({ query: MonitoringPageDocument });
  useRefetchOnActivity(refetch);
  const { run } = useActivity();
  const [starting, start] = useMutation(RunMonitoringDocument);
  const [selected, setSelected] = useState<string | null>(null);

  const runs = data?.monitoringRuns ?? [];
  const current = selected ?? runs.find((r) => r.status !== "RUNNING")?.id ?? null;
  useEffect(() => {
    // după o rulare nouă terminată, arată raportul ei
    if (run?.status === "DONE") setSelected(run.id);
  }, [run?.status, run?.id]);

  const [{ data: report, fetching: reportLoading }, refetchReport] = useQuery({
    query: MonitoringRunReportDocument,
    variables: { id: current ?? "" },
    pause: !current,
  });
  useRefetchOnActivity((o) => current && refetchReport(o));

  const busy = run?.status === "RUNNING" || runs.some((r) => r.status === "RUNNING");

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Monitorizare</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Automat în fiecare luni la 06:00 (Europe/Bucharest), plus la cerere. Fiecare rulare verifică conturile, procesează clipurile noi și recalculează dosarele, graful și
            scorurile campaniilor active.
          </p>
        </div>
        <Button onClick={() => start({})} loading={starting.fetching} disabled={busy}>
          {busy ? "Monitorizare în curs…" : "Rulează monitorizarea acum"}
        </Button>
      </div>
      <ErrorBox error={starting.error ?? error} />

      <div className="grid gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
        <Card title="Rulări" className="self-start">
          {fetching && !data && <Loading />}
          <ul className="-m-2 space-y-1">
            {runs.map((r) => (
              <li key={r.id}>
                <button
                  onClick={() => setSelected(r.id)}
                  className={`w-full rounded-lg px-3 py-2 text-left text-sm transition ${current === r.id ? "bg-slate-900 text-white" : "hover:bg-slate-50"}`}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-medium">#{r.id}</span>
                    <span className={current === r.id ? "text-slate-300" : "text-slate-500"}>{TRIGGER_LABEL[r.trigger]}</span>
                    <span className="ml-auto">
                      <Pill tone={r.status === "DONE" ? "emerald" : r.status === "FAILED" ? "rose" : "sky"}>{STATUS_LABEL[r.status]}</Pill>
                    </span>
                  </div>
                  <div className={`mt-0.5 text-xs ${current === r.id ? "text-slate-300" : "text-slate-500"}`}>
                    {fmtDateTime(r.startedAt)} · {r.accountsChecked} conturi · {r.newVideos} clipuri noi · {r.alertsCreated} alerte
                    {(r.errors as unknown[]).length > 0 && ` · ${(r.errors as unknown[]).length} erori`}
                  </div>
                </button>
              </li>
            ))}
            {data && !runs.length && <li className="px-3 py-2 text-sm text-slate-500">Nicio rulare încă.</li>}
          </ul>
        </Card>

        <Card title={current ? `Raportul rulării #${current}` : "Raport"}>
          {reportLoading && !report && <Loading />}
          {report?.monitoringRun?.reportMd ? (
            <Markdown source={report.monitoringRun.reportMd} />
          ) : (
            current && !reportLoading && <p className="text-sm text-slate-500">Raportul se scrie la finalul rulării.</p>
          )}
        </Card>
      </div>
    </div>
  );
}
