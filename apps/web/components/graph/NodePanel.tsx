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
    <aside className="flex h-full w-full flex-col overflow-hidden bg-white">
      <header className="flex items-start justify-between gap-2 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h3 className="truncate text-base font-semibold text-ink">@{inf?.handle ?? handles.get(id) ?? id}</h3>
          {inf && (
            <p className="text-xs text-muted">
              {inf.displayName ? `${inf.displayName} · ` : ""}
              {PLATFORM_LABEL[inf.platform]} · {fmtCount(inf.followers)} followeri · {accountStatus({ ...inf, videoCount: 0 }).label}
              {inf.inRoster && " · roster"}
            </p>
          )}
        </div>
        <button onClick={onClose} className="-mt-2 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-wash hover:text-ink" aria-label="Închide">
          ✕
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 text-sm">
        <ErrorBox error={error} />
        {fetching && !inf && <Loading />}
        {inf && !inf.isAnalyzed && (
          <p className="rounded-lg bg-wash px-3 py-2 text-muted">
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
                  <li key={i} className="leading-relaxed text-ink">
                    {s.text} <VideoChips ids={s.videos.map((v) => v.id)} urls={new Map(s.videos.map((v) => [v.id, v.url]))} max={2} />
                  </li>
                ))}
              </ul>
            )}

            <div>
              <p className="mb-1 text-xs text-muted">Criterii cu dovezi în {inf.processedCount} clipuri procesate (tăiate = fără informații):</p>
              <div className="flex flex-wrap gap-1">
                {inf.dossier
                  .filter((d) => d.criterion.source === "LLM")
                  .map((d) => (
                    <Pill key={d.criterion.id} tone={d.status === "FARA_INFORMATII" ? "slate" : "emerald"}>
                      <span className={d.status === "FARA_INFORMATII" ? "text-muted line-through decoration-slate-300" : ""}>{d.criterion.name}</span>
                    </Pill>
                  ))}
              </div>
            </div>

            {inf.alerts.length > 0 && (
              <ul className="space-y-1">
                {inf.alerts.map((a) => (
                  <li key={a.id} className="flex items-center gap-2 text-xs">
                    <SeverityBadge severity={a.severity} />
                    <span className="text-ink">{a.title}</span>
                  </li>
                ))}
              </ul>
            )}

            {campaignId && inf.score && (
              <div className="rounded-lg border border-line p-3">
                <div className="mb-2 flex items-baseline justify-between">
                  <span className="text-sm font-medium text-ink">Scor pentru campanie</span>
                  <span className="text-2xl font-semibold tabular-nums text-ink">{fmtScore(inf.score.score)}</span>
                </div>
                <ScoreExplanation result={inf.score} lambda={lambda} handles={handles} />
              </div>
            )}
          </>
        )}
      </div>

      {inf?.isAnalyzed && (
        <footer className="border-t border-line px-4 py-2.5">
          <Link href={`/influencer/${id}${campaignId ? `?campaign=${campaignId}` : ""}`} className="text-sm font-medium text-cobalt hover:underline">
            Dosarul complet →
          </Link>
        </footer>
      )}
    </aside>
  );
}
