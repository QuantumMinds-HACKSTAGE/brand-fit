"use client";

import Link from "next/link";
import { useState } from "react";
import { RISK_THRESHOLD, fmtScore } from "@/lib/format";
import { LiveScore, ScoreBar } from "../ui";
import { ScoreExplanation, type ScoreLike } from "./ScoreExplanation";

export interface RankingRow extends ScoreLike {
  influencer: { id: string; handle: string; displayName?: string | null; inRoster: boolean };
}

/**
 * Clasamentul unei campanii. `compact` = lista din panoul de lângă graf (click selectează nodul);
 * altfel fiecare rând se extinde cu explicația completă.
 */
export function Ranking({
  rows,
  campaignId,
  lambda,
  compact,
  selectedId,
  onSelect,
  teamIds,
}: {
  rows: RankingRow[];
  campaignId: string;
  lambda?: number;
  compact?: boolean;
  selectedId?: string | null;
  onSelect?: (influencerId: string) => void;
  teamIds?: Set<string>;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const handles = new Map(rows.map((r) => [r.influencer.id, r.influencer.handle]));

  if (!rows.length) return <p className="py-4 text-sm text-slate-500">Campania nu are încă scoruri. Apasă „Scorează”.</p>;

  return (
    <ol className="divide-y divide-slate-100">
      {rows.map((r, i) => {
        const id = r.influencer.id;
        const expanded = !compact && open === id;
        const hard = r.score === 0 && r.risk >= 1;
        return (
          <li key={id} className={selectedId === id ? "bg-sky-50" : ""}>
            <button
              type="button"
              onClick={() => (compact ? onSelect?.(id) : setOpen(expanded ? null : id))}
              className="grid w-full grid-cols-[1.5rem_1fr_auto] items-center gap-x-2 px-2 py-2 text-left hover:bg-slate-50"
            >
              <span className="text-xs tabular-nums text-slate-400">{i + 1}</span>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-medium text-slate-900">@{r.influencer.handle}</span>
                  {teamIds?.has(id) && <span title="În echipa propusă" className="text-amber-500">★</span>}
                  {!r.influencer.inRoster && <span className="rounded bg-slate-100 px-1 text-[10px] text-slate-500">extern</span>}
                  {r.risk >= RISK_THRESHOLD && <span title={`Risc propriu ${fmtScore(r.risk)}`} className="h-2 w-2 shrink-0 rounded-full ring-2 ring-rose-500" />}
                  {r.penalty > 0 && <span className="text-[11px] text-rose-600">penalizat</span>}
                  {r.unverified.length > 0 && <span title="Criterii neverificate" className="text-[11px] text-amber-600">?</span>}
                </span>
                <ScoreBar value={r.score} className="mt-1" />
              </span>
              <span className="w-14 text-right text-sm font-semibold">
                {hard ? <span className="text-xs font-semibold text-rose-700">exclus</span> : <LiveScore campaignId={campaignId} influencerId={id} score={r.score} />}
              </span>
            </button>
            {expanded && (
              <div className="space-y-3 border-t border-slate-100 bg-slate-50/50 px-4 py-3">
                <ScoreExplanation result={r} lambda={lambda} handles={handles} />
                <Link href={`/influencer/${id}?campaign=${campaignId}`} className="inline-block text-sm text-sky-700 hover:underline">
                  Deschide dosarul complet →
                </Link>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
