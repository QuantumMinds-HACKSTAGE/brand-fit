"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ALERT_TYPE_LABEL, TRIGGER_LABEL, fmtAgo } from "@/lib/format";
import { useActivity, type AlertItem } from "./ActivityContext";
import { SeverityBadge } from "../ui";

export function ActivityPanel() {
  const { alerts, liveIds, run, markRead } = useActivity();
  const router = useRouter();
  const unread = alerts.filter((a) => !a.readAt).length;

  const open = (a: AlertItem) => {
    markRead(a.id);
    router.push(`/influencer/${a.influencer.id}?alert=${a.id}`);
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between px-4 pb-2 pt-4">
        <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
          </span>
          Activitate
        </h2>
        {unread > 0 && <span className="rounded-full bg-rose-600 px-2 py-0.5 text-xs font-semibold text-white">{unread} necitite</span>}
      </div>

      {run && <RunProgressCard run={run} />}

      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-4">
        {alerts.length === 0 && <li className="px-2 py-6 text-center text-sm text-slate-400">Nicio alertă încă.</li>}
        {alerts.map((a) => (
          <li key={a.id}>
            <div
              role="button"
              tabIndex={0}
              onClick={() => open(a)}
              onKeyDown={(e) => e.key === "Enter" && open(a)}
              className={`group cursor-pointer rounded-lg border px-3 py-2 text-left transition hover:border-slate-300 hover:bg-white ${
                liveIds.has(a.id) ? "animate-flash border-amber-300" : "border-transparent"
              } ${a.readAt ? "opacity-70" : ""}`}
            >
              <div className="flex items-center gap-2">
                {!a.readAt && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" />}
                <SeverityBadge severity={a.severity} />
                <span className="truncate text-xs text-slate-500">{ALERT_TYPE_LABEL[a.type] ?? a.type}</span>
                <span className="ml-auto shrink-0 text-[11px] text-slate-400">{fmtAgo(a.createdAt)}</span>
              </div>
              <p className={`mt-1 text-sm leading-snug ${a.readAt ? "text-slate-600" : "font-medium text-slate-900"}`}>{a.title}</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                <Link href={`/influencer/${a.influencer.id}`} onClick={(e) => e.stopPropagation()} className="hover:text-slate-900 hover:underline">
                  @{a.influencer.handle}
                </Link>
                {a.videos.slice(0, 3).map((v, i) => (
                  <a key={v.id} href={v.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="text-sky-700 hover:underline">
                    clip {i + 1} ↗
                  </a>
                ))}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RunProgressCard({ run }: { run: NonNullable<ReturnType<typeof useActivity>["run"]> }) {
  const running = run.status === "RUNNING";
  const pct = run.total ? Math.round((run.checked / run.total) * 100) : 0;
  return (
    <div className="mx-3 mb-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-medium text-slate-700">
          {running ? "Monitorizare în curs" : run.status === "FAILED" ? "Monitorizare eșuată" : "Monitorizare terminată"}
        </span>
        <span className="text-slate-400">{run.trigger ? TRIGGER_LABEL[run.trigger] : ""}</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
        <div className={`h-full rounded-full transition-all ${running ? "bg-sky-500" : "bg-emerald-500"}`} style={{ width: `${running ? pct : 100}%` }} />
      </div>
      <div className="mt-1.5 flex justify-between text-slate-500">
        <span>
          {run.checked}/{run.total} conturi
        </span>
        <span>{run.newVideos} clipuri noi</span>
        <span>{run.alertsCreated} alerte</span>
      </div>
    </div>
  );
}
