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
    <aside className="pointer-events-auto flex max-h-full w-[400px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white/95 shadow-xl backdrop-blur">
      <header className="flex items-start justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div>
          {edge ? (
            <h3 className="text-base font-semibold text-slate-900">
              <Link href={`/influencer/${edge.source.id}`} className="hover:underline">
                @{edge.source.handle}
              </Link>
              <span className="px-1.5 text-slate-400">↔</span>
              <Link href={`/influencer/${edge.target.id}`} className="hover:underline">
                @{edge.target.handle}
              </Link>
            </h3>
          ) : (
            <h3 className="text-base font-semibold text-slate-900">Relație</h3>
          )}
          {edge && (
            <p className="text-xs text-slate-500">
              apropiere w {fmtScore(edge.weight)} · afinitate {fmtScore(edge.affinity)}
            </p>
          )}
        </div>
        <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Închide">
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
              <p className="text-xs text-slate-500">Doar afinitate (sunet sau brand comun): nu înseamnă apropiere și nu intră în penalizare.</p>
            )}
            <h4 className="pt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Clipuri-dovadă</h4>
            <ul className="space-y-2">
              {edge.interactions.map((i, idx) => (
                <li key={idx} className="rounded-lg border border-slate-200 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-800">{INTERACTION_LABEL[i.type] ?? i.type}</span>
                    <span className="text-slate-400">{fmtDate(i.ts)}</span>
                    <span className="rounded bg-slate-100 px-1 text-[10px] text-slate-500">{i.source === "llm" ? "din conținut (LLM)" : "din metadate"}</span>
                    <a href={i.video.url} target="_blank" rel="noreferrer" className="ml-auto text-sky-700 hover:underline">
                      clipul lui @{i.video.influencer.handle} ↗
                    </a>
                  </div>
                  {i.evidenceText && <p className="mt-1 text-slate-700">{i.evidenceText}</p>}
                </li>
              ))}
              {edge.interactions.length === 0 && <li className="text-slate-400">Nicio interacțiune înregistrată.</li>}
            </ul>
          </>
        )}
      </div>
    </aside>
  );
}
