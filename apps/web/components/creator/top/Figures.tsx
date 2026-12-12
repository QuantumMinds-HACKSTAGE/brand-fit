"use client";

// Cifrele contului, fiecare cu locul ei printre ceilalți creatori monitorizați. Cifra apare imediat;
// punctele celorlalți vin după, în spațiul deja rezervat. Poziția spune mărimea, nu calitatea.

import { useMemo, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Avatar } from "@/components/visual";
import { fmtCount, fmtPct } from "@/lib/format";
import { TONE_FILL, figuresOf, type Clip, type ClipTone, type Peer, type TopInf } from "./data";
import { clamp, median, useWidth } from "./scale";

type Key = keyof ReturnType<typeof figuresOf>;
const perWeek = (x: number) => (x >= 100 ? String(Math.round(x)) : String(Math.round(x * 10) / 10));
// numerele care variază de sute de ori stau pe scară logaritmică; altfel toți ar fi înghesuiți în stânga
const METRICS: { key: Key; label: (clips: number) => string; fmt: (x: number) => string; to: (x: number) => number }[] = [
  { key: "followers", label: () => "urmăritori", fmt: fmtCount, to: Math.log10 },
  { key: "views", label: (n) => (n === 1 ? "vizualizări, un singur clip" : `vizualizări pe clip, mediana ${n < 20 ? `celor ${n}` : "ultimelor 20"}`), fmt: fmtCount, to: Math.log10 },
  { key: "engagement", label: () => "engagement: aprecieri, comentarii, distribuiri", fmt: fmtPct, to: (x) => x },
  { key: "posts", label: () => "clipuri pe săptămână, în ultimele 8", fmt: perWeek, to: (x) => Math.log10(1 + x) },
];

export function Figures({ inf, peers, clips, signalsReady }: { inf: TopInf; peers: Peer[] | null; clips: Clip[]; signalsReady: boolean }) {
  const own = figuresOf(inf);
  const others = useMemo(() => (peers ?? []).filter((p) => p.id !== inf.id && p.isAnalyzed), [peers, inf.id]);
  return (
    <div>
      <dl className="grid gap-y-4 md:grid-cols-3 md:gap-x-8 md:gap-y-6 xl:grid-cols-5">
        {METRICS.filter((m) => m.key === "followers" || inf.videoCount > 0).map((m) => (
          <Figure key={m.key} value={own[m.key] == null ? "–" : m.fmt(own[m.key]!)} label={m.label(inf.videoCount)}>
            <Strip metric={m} inf={inf} own={own[m.key]} others={others} />
          </Figure>
        ))}
        {inf.videoCount > 0 && <ReadFigure inf={inf} clips={clips} ready={signalsReady} />}
      </dl>
      <p className="mt-3 min-h-8 text-xs text-muted md:min-h-4">
        {others.length > 0 && `Punctele gri sunt ceilalți ${others.length} creatori monitorizați, linia verticală e mediana lor. Poziția arată mărimea, nu calitatea.`}
      </p>
    </div>
  );
}

/** Pe telefon: cifra în stânga, graficul în dreapta. Pe ecran lat: cifra deasupra. */
function Figure({ value, label, children }: { value: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8.25rem_minmax(0,1fr)] items-center gap-x-4 md:flex md:flex-col md:items-stretch">
      <dt className="col-start-1 row-start-2 self-start text-xs leading-snug text-muted md:order-2 md:min-h-[2.1rem] md:pr-2">{label}</dt>
      <dd className="col-start-1 row-start-1 self-end text-2xl leading-tight font-semibold md:order-1 md:self-start">{value}</dd>
      <dd className="col-start-2 row-span-2 row-start-1 min-w-0 md:order-3 md:mt-1">{children}</dd>
    </div>
  );
}

function Strip({ metric, inf, own, others }: { metric: (typeof METRICS)[number]; inf: TopInf; own: number | null; others: Peer[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const R = 3.5;
  const H = 34;
  const MID = H / 2;

  const s = useMemo(() => {
    const list = others.flatMap((p) => {
      const v = figuresOf(p)[metric.key];
      return v == null ? [] : [{ p, v }];
    }).sort((a, b) => a.v - b.v);
    if (list.length < 3 || !width) return null;
    const all = [...list.map((d) => d.v), ...(own == null ? [] : [own])];
    const lo = Math.min(...all);
    const hi = Math.max(...all);
    const x = (v: number) => 12 + ((metric.to(v) - metric.to(lo)) / (metric.to(hi) - metric.to(lo) || 1)) * (width - 24);
    // punctele care s-ar suprapune se așază pe rânduri, în jurul liniei de mijloc
    const rows = [0, 1, -1].map((k) => ({ k, last: -Infinity }));
    const dots = list.map((d) => {
      const px = x(d.v);
      const row = rows.find((r) => px - r.last >= R * 2 + 1) ?? rows.reduce((a, b) => (a.last < b.last ? a : b));
      row.last = px;
      return { ...d, x: px, y: MID + row.k * (R * 2 + 1.5) };
    });
    const med = median(list.map((d) => d.v));
    return { dots, lo, hi, med, medX: x(med), ownX: own == null ? null : x(own), below: own == null ? 0 : list.filter((d) => d.v < own).length };
  }, [others, width, own, metric]);

  const pick = (e: PointerEvent) => {
    if (!s) return;
    const box = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - box.left;
    const py = e.clientY - box.top;
    let best: number | null = null;
    let dist = 40;
    s.dots.forEach((d, i) => {
      const k = Math.hypot(d.x - px, (d.y - py) * 0.6);
      if (k < dist) [best, dist] = [i, k];
    });
    setActive(best);
  };
  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step && s) {
      setActive((a) => clamp((a ?? (step > 0 ? -1 : s.dots.length)) + step, 0, s.dots.length - 1));
      e.preventDefault();
    } else if (e.key === "Escape") setActive(null);
  };

  const a = active != null && s ? s.dots[active] : null;
  const medLabel = s ? `mediana lor ${metric.fmt(s.med)}` : "";
  // capetele dispar când eticheta medianei ajunge peste ele
  const half = medLabel.length * 3.3;
  const mx = s ? clamp(s.medX, half, width - half) : 0;

  return (
    <div ref={ref} className="relative h-[52px]">
      {s && (
        <svg
          width={width}
          height={52}
          role="img"
          tabIndex={0}
          aria-label={`${metric.label(inf.videoCount)}: ${own == null ? "necunoscut" : `${metric.fmt(own)}, mai mult decât ${s.below} din ${s.dots.length} creatori`}. Mediana lor: ${metric.fmt(s.med)}.`}
          className="block overflow-visible rounded-sm"
          style={{ touchAction: "pan-y" }}
          onPointerDown={pick}
          onPointerMove={pick}
          onPointerLeave={(e) => e.pointerType !== "touch" && setActive(null)}
          onKeyDown={onKey}
          onBlur={() => setActive(null)}
        >
          <rect width={width} height={52} fill="transparent" />
          <line x1={0} x2={width} y1={MID} y2={MID} stroke="var(--color-line)" />
          {s.dots.map((d) => (
            <circle key={d.p.id} cx={d.x} cy={d.y} r={R} fill="#b9bfcc" stroke="#fff" strokeWidth={1} />
          ))}
          <line x1={s.medX} x2={s.medX} y1={3} y2={H} stroke="var(--color-muted)" strokeWidth={1.5} />
          {a && <circle cx={a.x} cy={a.y} r={R + 1.5} fill="var(--color-ink)" stroke="#fff" strokeWidth={1.5} />}
          <text x={mx} y={47} textAnchor="middle" className="fill-muted text-[12px] tabular-nums">{medLabel}</text>
          {mx - half > 34 && <text x={0} y={47} className="fill-muted text-[12px] tabular-nums">{metric.fmt(s.lo)}</text>}
          {mx + half < width - 38 && <text x={width} y={47} textAnchor="end" className="fill-muted text-[12px] tabular-nums">{metric.fmt(s.hi)}</text>}
        </svg>
      )}
      {s?.ownX != null && (
        <span className="pointer-events-none absolute flex rounded-full bg-white p-[2px] ring-2 ring-cobalt" style={{ left: s.ownX - 12, top: MID - 12 }}>
          <Avatar handle={inf.handle} name={inf.displayName} size={20} />
        </span>
      )}
      {a && (
        <div
          className="pointer-events-none absolute z-20 flex w-max max-w-[220px] -translate-x-1/2 items-center gap-2 rounded-lg bg-white px-2 py-1.5 text-xs shadow-pop ring-1 ring-line"
          style={{ left: clamp(a.x, Math.min(90, width / 2), Math.max(width - 90, width / 2)), bottom: 52 }}
        >
          <Avatar handle={a.p.handle} name={a.p.displayName} size={24} />
          <span className="min-w-0">
            <b className="block font-semibold text-ink">{metric.fmt(a.v)}</b>
            <span className="block truncate text-muted">@{a.p.handle}</span>
          </span>
        </div>
      )}
    </div>
  );
}

/** Câte clipuri au semnale, din câte s-au citit. Bara arată și partea necitită: fără semnale nu înseamnă „curat”. */
function ReadFigure({ inf, clips, ready }: { inf: TopInf; clips: Clip[]; ready: boolean }) {
  const n = (t: ClipTone) => clips.filter((c) => c.tone === t).length;
  const unread = Math.max(0, inf.videoCount - inf.reviewedClips);
  const check = n("check");
  const parts = ready ? (["solid", "check", "none", "unread"] as ClipTone[]).map((t) => ({ t, n: n(t) })) : [];
  const total = clips.length || 1;
  const foot = [ready && check > 0 && `încă ${check} de verificat`, unread > 0 && `${unread} necitite`].filter(Boolean).join(", ");
  return (
    <Figure
      value={
        inf.reviewedClips ? (
          <>
            {inf.flaggedClips} <span className="text-base font-medium text-muted">din {inf.reviewedClips}</span>
          </>
        ) : (
          "–"
        )
      }
      label={inf.reviewedClips ? "clipuri citite au semnale confirmate sau citate" : "niciun clip citit încă"}
    >
      <div className="h-[52px]">
        <div className="flex h-[34px] items-center gap-[2px]">
          {inf.videoCount > 0 && (parts.length ? parts : [{ t: "unread" as ClipTone, n: 0 }]).map((p) =>
            p.n ? (
              <span key={p.t} className="h-2 min-w-[3px] first:rounded-l-full last:rounded-r-full" style={{ flexGrow: p.n / total, flexBasis: 0, background: TONE_FILL[p.t] }} />
            ) : null,
          )}
        </div>
        <p className="text-xs leading-[18px] text-muted">{foot || (inf.reviewedClips ? "toate clipurile sunt citite" : "")}</p>
      </div>
    </Figure>
  );
}
