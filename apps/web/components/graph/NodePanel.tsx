"use client";

import Link from "next/link";
import { useQuery } from "urql";
import { NodePanelDocument } from "@/gql/graphql";
import { PLATFORM_LABEL, accountStatus, fmtCount, fmtScore } from "@/lib/format";
import { useRefetchOnActivity } from "../activity/ActivityContext";
import { ScoreExplanation } from "../campaigns/ScoreExplanation";
import { ErrorBox, Loading, Pill, SeverityBadge, VideoChips } from "../ui";

export function NodePanel({
  id,
  campaignId,
  lambda,
  handles,
  onClose,
}: {
  id: string;
  campaignId: string | null;
  lambda?: number;
  handles: Map<string, string>;
  onClose: () => void;
}) {
  const [{ data, fetching, error }, refetch] = useQuery({
    query: NodePanelDocument,
    variables: { id, campaignId: campaignId ?? "", hasCampaign: !!campaignId },
  });
  useRefetchOnActivity(refetch);
  const inf = data?.influencer;

  return (
    <aside className="pointer-events-auto flex max-h-full w-[400px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white/95 shadow-xl backdrop-blur">
      <header className="flex items-start justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0">
          <h3 className="truncate text-base font-semibold text-slate-900">@{inf?.handle ?? handles.get(id) ?? id}</h3>
          {inf && (
            <p className="text-xs text-slate-500">
              {inf.displayName ? `${inf.displayName} · ` : ""}
              {PLATFORM_LABEL[inf.platform]} · {fmtCount(inf.followers)} followeri · {accountStatus({ ...inf, videoCount: 0 }).label}
              {inf.inRoster && " · roster"}
            </p>
          )}
        </div>
        <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Închide">
          ✕
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 text-sm">
        <ErrorBox error={error} />
        {fetching && !inf && <Loading />}
        {inf && !inf.isAnalyzed && (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-slate-600">
            {inf.tracked
              ? "Cont adăugat, încă neprocesat: nu are dosar și nu are scor."
              : "Nod extern, neanalizat: apare doar în mențiunile sau colaborările altor conturi. Riscul lui este necunoscut, nu zero, așa că nu penalizează pe nimeni."}
          </p>
        )}
        {inf?.isAnalyzed && (
          <>
            {inf.profile.length > 0 && (
              <ul className="space-y-1.5">
                {inf.profile.slice(0, 5).map((s, i) => (
                  <li key={i} className="leading-relaxed text-slate-700">
                    {s.text} <VideoChips ids={s.videos.map((v) => v.id)} urls={new Map(s.videos.map((v) => [v.id, v.url]))} max={2} />
                  </li>
                ))}
              </ul>
            )}

            <div>
              <p className="mb-1 text-[11px] text-slate-500">Criterii cu dovezi în {inf.processedCount} clipuri procesate (tăiate = fără informații):</p>
              <div className="flex flex-wrap gap-1">
                {inf.dossier
                  .filter((d) => d.criterion.source === "LLM")
                  .map((d) => (
                    <Pill key={d.criterion.id} tone={d.status === "FARA_INFORMATII" ? "slate" : "emerald"}>
                      <span className={d.status === "FARA_INFORMATII" ? "text-slate-400 line-through decoration-slate-300" : ""}>{d.criterion.name}</span>
                    </Pill>
                  ))}
              </div>
            </div>

            {inf.alerts.length > 0 && (
              <ul className="space-y-1">
                {inf.alerts.map((a) => (
                  <li key={a.id} className="flex items-center gap-2 text-xs">
                    <SeverityBadge severity={a.severity} />
                    <span className="text-slate-700">{a.title}</span>
                  </li>
                ))}
              </ul>
            )}

            {campaignId && inf.score && (
              <div className="rounded-lg border border-slate-200 p-3">
                <div className="mb-2 flex items-baseline justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Scor pentru campanie</span>
                  <span className="text-2xl font-semibold tabular-nums text-slate-900">{fmtScore(inf.score.score)}</span>
                </div>
                <ScoreExplanation result={inf.score} lambda={lambda} handles={handles} />
              </div>
            )}
          </>
        )}
      </div>

      {inf?.isAnalyzed && (
        <footer className="border-t border-slate-100 px-4 py-2.5">
          <Link href={`/influencer/${id}${campaignId ? `?campaign=${campaignId}` : ""}`} className="text-sm font-medium text-sky-700 hover:underline">
            Dosarul complet →
          </Link>
        </footer>
      )}
    </aside>
  );
}
