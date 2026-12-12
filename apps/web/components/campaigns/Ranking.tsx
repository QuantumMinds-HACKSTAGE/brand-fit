"use client";

import Link from "next/link";
import { Fragment, useState } from "react";
import { RISK_THRESHOLD, fmtScore } from "@/lib/format";
import { LiveScore, ScoreBar, useCriteriaNames } from "../ui";
import { ScoreExplanation, type ScoreLike } from "./ScoreExplanation";
import { Avatar, Ring } from "../visual";

export interface RankingRow extends ScoreLike {
  influencer: { id: string; handle: string; displayName?: string | null; inRoster: boolean };
}

/**
 * Clasamentul unei campanii. `compact` = lista din panoul de lângă graf (click selectează nodul);
 * altfel un tabel cu fit, risc, penalizare și scor, iar fiecare rând se extinde cu explicația completă.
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
  const name = useCriteriaNames();
  const handles = new Map(rows.map((r) => [r.influencer.id, r.influencer.handle]));

  if (!rows.length) return <p className="p-4 text-sm text-slate-500">Campania nu are încă scoruri. Apasă „Scorează”.</p>;

  if (compact) {
    return (
      <ol className="divide-y divide-slate-100">
        {rows.map((r, i) => {
          const id = r.influencer.id;
          const hard = r.score === 0 && r.risk >= 1;
          return (
            <li key={id} className={selectedId === id ? "bg-sky-50" : ""}>
              <button type="button" onClick={() => onSelect?.(id)} className="grid w-full grid-cols-[1.25rem_auto_1fr_auto] items-center gap-x-2 px-2 py-2 text-left hover:bg-canvas">
                <span className="text-xs tabular-nums text-muted">{i + 1}</span>
                <Avatar handle={r.influencer.handle} name={r.influencer.displayName} size={30} roster={r.influencer.inRoster} />
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-medium text-slate-900">@{r.influencer.handle}</span>
                    {teamIds?.has(id) && <span title="În echipa propusă" className="text-amber-500">★</span>}
                    {r.risk >= RISK_THRESHOLD && <span title={`Risc propriu ${fmtScore(r.risk)}`} className="h-2 w-2 shrink-0 rounded-full ring-2 ring-rose-500" />}
                    {r.penalty > 0 && <span className="text-[11px] text-rose-600">penalizat</span>}
                    {r.unverified.length > 0 && (
                      <span title={`Fără dovezi pentru: ${r.unverified.map(name).join(", ")}`} className="text-[11px] text-amber-600">
                        ?
                      </span>
                    )}
                  </span>
                  <ScoreBar value={r.score} className="mt-1" />

                </span>
                <span className="w-14 text-right text-sm font-semibold">
                  {hard ? <span className="text-xs font-semibold text-rose-700">exclus</span> : <LiveScore campaignId={campaignId} influencerId={id} score={r.score} />}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    );
  }

  const podium = rows.filter((r) => !(r.score === 0 && r.risk >= 1)).slice(0, 3);
  return (
    <div className="overflow-x-auto">
      {podium.length > 0 && (
        <div className="grid gap-3 p-4 sm:grid-cols-3">
          {podium.map((r, i) => (
            <Link
              key={r.influencer.id}
              href={`/influencer/${r.influencer.id}?campaign=${campaignId}`}
              className={`flex items-center gap-3 rounded-2xl p-3 transition hover:brightness-[0.98] ${["bg-[#eef6ff]", "bg-[#f4f1ff]", "bg-[#effcf6]"][i]}`}
            >
              <span className="font-display text-3xl font-semibold text-ink/20">{i + 1}</span>
              <Avatar handle={r.influencer.handle} name={r.influencer.displayName} size={44} roster={r.influencer.inRoster} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-display text-[15px] font-semibold text-ink">@{r.influencer.handle}</span>
                <span className="block text-[11px] text-muted">
                  fit {fmtScore(r.fit)}
                  {r.risk >= RISK_THRESHOLD && <span className="text-rose-600">, risc {fmtScore(r.risk)}</span>}
                </span>
              </span>
              <Ring value={r.score} size={48} stroke={5}>
                <span className="text-xs">{fmtScore(r.score)}</span>
              </Ring>
            </Link>
          ))}
        </div>
      )}
      <table className="w-full text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
          <tr>
            <th className="w-8 px-3 py-2 text-right font-medium">#</th>
            <th className="px-3 py-2 text-left font-medium">Influencer</th>
            <th className="px-3 py-2 text-right font-medium" title="Potrivirea cu criteriile cerute, ponderată">
              Fit
            </th>
            <th className="px-3 py-2 text-right font-medium" title="Cea mai gravă condiție exclusă găsită în clipuri">
              Risc
            </th>
            <th className="px-3 py-2 text-right font-medium" title="Din vecinii apropiați cu risc (un hop)">
              Penalizare
            </th>
            <th className="w-36 px-3 py-2 text-right font-medium">Scor</th>
            <th className="px-3 py-2 text-left font-medium" title="Criterii cerute fără dovezi în dosar; contează cu 0.5">
              Neverificat
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r, i) => {
            const id = r.influencer.id;
            const expanded = open === id;
            const hard = r.score === 0 && r.risk >= 1;
            return (
              <Fragment key={id}>
                <tr onClick={() => setOpen(expanded ? null : id)} className={`cursor-pointer hover:bg-slate-50 ${expanded ? "bg-slate-50" : ""}`}>
                  <td className="px-3 py-2 text-right text-xs tabular-nums text-slate-400">{i + 1}</td>
                  <td className="px-3 py-2">
                    <span className="flex items-center gap-1.5">
                      <span className="text-slate-400">{expanded ? "▾" : "▸"}</span>
                      <Avatar handle={r.influencer.handle} name={r.influencer.displayName} size={26} roster={r.influencer.inRoster} />
                      <span className="font-medium text-ink">@{r.influencer.handle}</span>
                      {teamIds?.has(id) && <span title="În echipa propusă" className="text-amber-500">★</span>}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right text-xs"><span className="flex items-center justify-end gap-1.5"><span className="h-1.5 w-10 overflow-hidden rounded-full bg-canvas"><span className="block h-full rounded-full" style={{ width: `${Math.min(1, r.fit) * 100}%`, background: "#10b981" }} /></span><span className="w-8 tabular-nums">{fmtScore(r.fit)}</span></span></td>
                  <td className={`px-3 py-2 text-right text-xs ${r.risk >= RISK_THRESHOLD ? "font-semibold text-rose-700" : ""}`}><span className="flex items-center justify-end gap-1.5"><span className="h-1.5 w-10 overflow-hidden rounded-full bg-canvas"><span className="block h-full rounded-full" style={{ width: `${Math.min(1, r.risk) * 100}%`, background: "#ef4444" }} /></span><span className="w-8 tabular-nums">{fmtScore(r.risk)}</span></span></td>
                  <td className={`px-3 py-2 text-right text-xs ${r.penalty > 0 ? "text-rose-700" : ""}`}><span className="flex items-center justify-end gap-1.5"><span className="h-1.5 w-10 overflow-hidden rounded-full bg-canvas"><span className="block h-full rounded-full" style={{ width: `${Math.min(1, r.penalty) * 100}%`, background: "#f59e0b" }} /></span><span className="w-8 tabular-nums">{fmtScore(r.penalty)}</span></span></td>
                  <td className="px-3 py-2">
                    <span className="flex items-center justify-end gap-2">
                      <ScoreBar value={r.score} className="w-16" />
                      <span className="w-12 text-right font-semibold">
                        {hard ? <span className="text-xs text-rose-700">exclus</span> : <LiveScore campaignId={campaignId} influencerId={id} score={r.score} />}
                      </span>
                    </span>
                  </td>
                  <td className="px-3 py-2 text-xs text-amber-700">{r.unverified.map(name).join(", ")}</td>
                </tr>
                {expanded && (
                  <tr>
                    <td colSpan={7} className="space-y-3 border-t border-slate-100 bg-slate-50/50 px-6 py-4">
                      <ScoreExplanation result={r} lambda={lambda} handles={handles} />
                      <Link href={`/influencer/${id}?campaign=${campaignId}`} className="mt-3 inline-block text-sm text-sky-700 hover:underline">
                        Deschide dosarul complet →
                      </Link>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
