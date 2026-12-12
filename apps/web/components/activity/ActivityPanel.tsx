"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ALERT_TYPE_LABEL, TRIGGER_LABEL, fmtAgo } from "@/lib/format";
import { useActivity, type AlertItem } from "./ActivityContext";
import { ScoreBar, SeverityBadge, VideoChips } from "../ui";
import { Avatar } from "../visual";

/** Panoul din clopoțel: listă într-un popover pe desktop, pe tot ecranul pe telefon (cadrul e în TopBar). */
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
      <div className="flex items-baseline justify-between gap-3 px-4 pt-4 pb-3">
        <h2 className="text-lg font-semibold text-ink md:text-base">Activitate</h2>
        {unread > 0 && <span className="text-sm text-muted">{unread === 1 ? "1 necitită" : `${unread} necitite`}</span>}
      </div>

      {run && <RunProgress run={run} />}

      <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto overscroll-contain border-t border-line pb-[env(safe-area-inset-bottom)]">
        {alerts.length === 0 && (
          <li className="px-4 py-10 text-sm leading-relaxed text-muted">
            Nicio alertă încă. Apar aici când monitorizarea găsește ceva nou în clipuri.{" "}
            <Link href="/monitoring" className="font-medium text-cobalt hover:underline">
              Vezi monitorizarea
            </Link>
          </li>
        )}
        {alerts.map((a) => (
          // butonul acoperă tot rândul; linkurile stau deasupra lui
          <li key={a.id} className={`relative flex gap-3 px-4 py-3.5 hover:bg-wash ${liveIds.has(a.id) ? "animate-flash" : ""}`}>
            <Avatar handle={a.influencer.handle} size={40} />
            <div className="min-w-0 flex-1">
              <button type="button" onClick={() => open(a)} className={`text-left text-sm leading-snug after:absolute after:inset-0 ${a.readAt ? "text-muted" : "font-medium text-ink"}`}>
                {a.title}
              </button>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                <span>@{a.influencer.handle}</span>
                <span>{fmtAgo(a.createdAt)}</span>
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                <SeverityBadge severity={a.severity} />
                <span>{ALERT_TYPE_LABEL[a.type] ?? a.type}</span>
                <span className="relative z-10">
                  <VideoChips ids={a.videos.map((v) => v.id)} max={3} />
                </span>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RunProgress({ run }: { run: NonNullable<ReturnType<typeof useActivity>["run"]> }) {
  const running = run.status === "RUNNING";
  return (
    <div className="px-4 pb-4 text-xs text-muted" role="status">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-ink">{running ? "Monitorizare în curs" : run.status === "FAILED" ? "Monitorizare eșuată" : "Monitorizare terminată"}</span>
        <span>{run.trigger ? TRIGGER_LABEL[run.trigger] : ""}</span>
      </div>
      <ScoreBar value={running ? (run.total ? run.checked / run.total : 0) : 1} color={running ? "#2f5bea" : "#8b90a0"} className="my-2" />
      <p className="tabular-nums">
        {run.checked} din {run.total} conturi, {run.newVideos} clipuri noi, {run.alertsCreated} alerte
      </p>
    </div>
  );
}
