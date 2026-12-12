"use client";

import Link from "next/link";
import { useQuery } from "urql";
import { EdgePanelDocument } from "@/gql/graphql";
import { INTERACTION_LABEL, fmtDate, fmtScore } from "@/lib/format";
import { useRefetchOnActivity } from "../activity/ActivityContext";
import { ErrorBox, Loading, Pill } from "../ui";

const BREAKDOWN_LABEL: Record<string, string> = {
  co_appearance: "co-apariții",
  duet_stitch: "duet / stitch",
  mention: "mențiuni",
  shared_sound: "sunet comun",
  shared_brand: "brand comun",
};

export function EdgePanel({ source, target, campaignId, onClose }: { source: string; target: string; campaignId: string | null; onClose: () => void }) {
  const [{ data, fetching, error }, refetch] = useQuery({
    query: EdgePanelDocument,
    variables: { source, target, campaignId: campaignId ?? "", hasCampaign: !!campaignId },
  });
  useRefetchOnActivity(refetch);
  const edge = data?.edge;
  const breakdown = (edge?.breakdown ?? {}) as Record<string, number>;

  return (
    <aside className="flex h-full w-full flex-col overflow-hidden bg-white">
      <header className="flex items-start justify-between gap-2 border-b border-line px-4 py-3">
        <div>
          {edge ? (
            <h3 className="text-base font-semibold text-ink">
              <Link href={`/influencer/${edge.source.id}`} className="hover:underline">
                @{edge.source.handle}
              </Link>
              <span className="px-1.5 text-muted">↔</span>
              <Link href={`/influencer/${edge.target.id}`} className="hover:underline">
                @{edge.target.handle}
              </Link>
            </h3>
          ) : (
            <h3 className="text-base font-semibold text-ink">Relație</h3>
          )}
          {edge && (
            <p className="text-xs text-muted">
              apropiere w {fmtScore(edge.weight)} · afinitate {fmtScore(edge.affinity)}
            </p>
          )}
        </div>
        <button onClick={onClose} className="-mt-2 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-wash hover:text-ink" aria-label="Închide">
          ✕
        </button>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm">
        <ErrorBox error={error} />
        {fetching && !edge && <Loading />}
        {edge && (
          <>
            <div className="flex flex-wrap gap-1">
              {edge.penalizing && <Pill tone="rose">penalizează în campania selectată</Pill>}
              {Object.entries(breakdown).map(([k, n]) => (
                <Pill key={k}>
                  {n} {BREAKDOWN_LABEL[k] ?? k}
                </Pill>
              ))}
            </div>
            {edge.weight < 0.1 && edge.affinity > 0 && (
              <p className="text-xs text-muted">Doar afinitate (sunet sau brand comun): nu înseamnă apropiere și nu intră în penalizare.</p>
            )}
            <h4 className="pt-1 text-sm font-medium text-ink">Clipuri-dovadă</h4>
            <ul className="space-y-2">
              {edge.interactions.map((i, idx) => (
                <li key={idx} className="rounded-lg border border-line px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-ink">{INTERACTION_LABEL[i.type] ?? i.type}</span>
                    <span className="text-muted">{fmtDate(i.ts)}</span>
                    <span className="rounded bg-wash px-1 text-xs text-muted">{i.source === "llm" ? "din conținut (LLM)" : "din metadate"}</span>
                    <a href={i.video.url} target="_blank" rel="noreferrer" className="ml-auto text-cobalt hover:underline">
                      clipul lui @{i.video.influencer.handle} ↗
                    </a>
                  </div>
                  {i.evidenceText && <p className="mt-1 text-ink">{i.evidenceText}</p>}
                </li>
              ))}
              {edge.interactions.length === 0 && <li className="text-muted">Nicio interacțiune înregistrată.</li>}
            </ul>
          </>
        )}
      </div>
    </aside>
  );
}
