"use client";

// Banda de clipuri: fiecare clip e o coloană, înălțimea barei e numărul de view-uri, iar dedesubt se aprind
// flag-urile verificării de fond pe clipurile în care au fost găsite. Click pe o coloană arată clipul și citatele.

import { useMemo, useState } from "react";
import { useQuery } from "urql";
import { BackgroundCheckDocument } from "@/gql/graphql";
import { fmtCount, fmtDate } from "@/lib/format";
import { EvidenceBadge } from "../ui";
import { FLAG_META, flagColor } from "../visual";

export interface StripVideo {
  id: string;
  url: string;
  postedAt: string;
  caption?: string | null;
  processed: boolean;
  metrics: unknown;
}

const views = (v: StripVideo) => Number((v.metrics as { views?: number } | null)?.views ?? 0);

export function ClipStrip({ influencerId, videos }: { influencerId: string; videos: StripVideo[] }) {
  const [{ data }] = useQuery({ query: BackgroundCheckDocument, variables: { id: influencerId } });
  const clips = useMemo(() => [...videos].sort((a, b) => a.postedAt.localeCompare(b.postedAt)), [videos]);
  const [selected, setSelected] = useState<string | null>(null);

  // rândurile: doar ce s-a găsit, flag-urile standard întâi
  const rows = useMemo(() => {
    const items = data?.influencer?.backgroundCheck.items ?? [];
    return items
      .filter((i) => i.search && i.search.status !== "DECLINED" && i.search.matches.length)
      .map((i) => ({
        key: i.key,
        label: FLAG_META[i.key]?.short ?? i.label,
        full: i.label,
        color: flagColor(i.key),
        brief: i.source === "brief",
        matches: new Map(i.search!.matches.map((m) => [m.video.id, m])),
      }));
  }, [data]);

  if (!clips.length) return null;
  const max = Math.max(1, ...clips.map(views));
  const sel = clips.find((c) => c.id === selected) ?? null;
  const selHits = sel ? rows.filter((r) => r.matches.has(sel.id)) : [];
  const first = clips[0].postedAt;
  const last = clips.at(-1)!.postedAt;

  return (
    <section className="rounded-2xl border border-line bg-white p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[17px] font-semibold tracking-tight text-ink">Clipurile, în ordine</h2>
        <p className="text-xs text-muted">
          {clips.length} clipuri, {fmtDate(first)} – {fmtDate(last)}. Înălțimea = views.
        </p>
      </div>

      <div className="mt-4 grid grid-cols-[88px_1fr] gap-x-3">
        <div className="flex h-28 flex-col justify-between py-0.5 text-right text-[10px] tabular-nums text-muted">
          <span>{fmtCount(max)}</span>
          <span>0</span>
        </div>
        <div className="flex h-28 items-end gap-[3px] border-b border-line">
          {clips.map((c, i) => {
            const hits = rows.filter((r) => r.matches.has(c.id));
            const on = c.id === selected;
            return (
              <button
                key={c.id}
                onClick={() => setSelected(on ? null : c.id)}
                title={`${fmtDate(c.postedAt)}: ${fmtCount(views(c))} views${hits.length ? `, ${hits.map((h) => h.label).join(", ")}` : ""}`}
                className="group relative flex h-full min-w-0 flex-1 items-end"
                aria-label={`Clipul din ${fmtDate(c.postedAt)}`}
                aria-pressed={on}
              >
                <span
                  className={`animate-grow block w-full rounded-t-[4px] transition-colors ${
                    !c.processed ? "bg-[repeating-linear-gradient(135deg,#dbe2ee_0_3px,#f3f5fa_3px_6px)]" : on ? "bg-ink" : hits.length ? "bg-cobalt/80 group-hover:bg-cobalt" : "bg-[#c9d3ea] group-hover:bg-[#aebce0]"
                  }`}
                  style={{ height: `${Math.max(4, (views(c) / max) * 100)}%`, animationDelay: `${i * 18}ms` }}
                />
              </button>
            );
          })}
        </div>

        {rows.map((r) => (
          <div key={r.key} className="contents">
            <div className="flex items-center justify-end gap-1.5 truncate py-1 text-right text-[11px] text-ink" title={r.full}>
              {r.brief ? <span className="truncate text-muted">brief: {r.full}</span> : r.label}
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: r.color }} />
            </div>
            <div className="flex items-center gap-[3px] border-b border-dashed border-line/70">
              {clips.map((c) => {
                const m = r.matches.get(c.id);
                return (
                  <button key={c.id} onClick={() => setSelected(c.id)} className="flex h-5 min-w-0 flex-1 items-center justify-center" tabIndex={m ? 0 : -1} aria-hidden={!m}>
                    {m && (
                      <span
                        className="block h-3 w-3 max-w-full rounded-full ring-2 ring-white"
                        style={{ background: r.color, opacity: m.evidenceType === "AMBIGUU" || m.evidenceType === "FRAME" ? 0.55 : 1 }}
                        title={`${r.full}: ${m.quote}`}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {!rows.length && data && <p className="mt-3 text-xs text-emerald-600">Niciun flag găsit în aceste clipuri.</p>}

      {sel && (
        <div className="mt-4 rounded-xl bg-canvas p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="font-display text-[15px] font-semibold text-ink">
              {fmtDate(sel.postedAt)}, {fmtCount(views(sel))} views
            </p>
            <a href={sel.url} target="_blank" rel="noreferrer" className="text-sm font-medium text-cobalt hover:underline">
              Deschide clipul
            </a>
          </div>
          {sel.caption && <p className="mt-1 text-sm text-muted">{sel.caption}</p>}
          {!sel.processed && <p className="mt-1 text-xs text-amber-700">Neprocesat încă: flag-urile apar după procesare.</p>}
          {selHits.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {selHits.map((h) => {
                const m = h.matches.get(sel.id)!;
                return (
                  <li key={h.key} className="flex items-start gap-2 text-sm">
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: h.color }} />
                    <span className="w-28 shrink-0 font-medium text-ink">{h.label}</span>
                    <span className="min-w-0 flex-1 text-ink/80">{m.quote}</span>
                    <EvidenceBadge type={m.evidenceType} />
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
