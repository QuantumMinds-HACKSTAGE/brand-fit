"use client";

// Câte clipuri a publicat în fiecare săptămână. Săptămânile goale rămân la vedere, cu 0: pauzele sunt chiar răspunsul căutat.

import { useMemo, useState, type KeyboardEvent } from "react";
import { DAY, clamp, count, fmtDay, timeTicks, useWidth, type Domain } from "./scale";
import type { Clip } from "./data";

export function RhythmChart({ clips, domain }: { clips: Clip[]; domain: Domain }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const compact = width < 400;
  const H = 248;
  const top = 22;
  const bottom = 26;
  const [active, setActive] = useState<number | null>(null);

  const weeks = useMemo(() => {
    const n = new Array<number>(domain.weeks).fill(0);
    for (const c of clips) n[clamp(Math.floor((c.t - domain.t0) / (7 * DAY)), 0, domain.weeks - 1)]++;
    return n;
  }, [clips, domain]);

  const max = Math.max(...weeks, 1);
  // sloturi late la conturile cu puține săptămâni ar lăsa coloanele pierdute; se lipesc de dreapta, unde e „azi”
  const slot = Math.min(width / weeks.length, 64);
  const x0 = width - slot * weeks.length;
  const bar = Math.min(24, slot - 4);
  const range = (i: number) => `${fmtDay(domain.t0 + i * 7 * DAY)} – ${fmtDay(domain.t0 + (i + 1) * 7 * DAY - DAY)}`;
  const empty = weeks.filter((w) => !w).length;

  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step) {
      setActive((a) => clamp((a ?? (step > 0 ? -1 : weeks.length)) + step, 0, weeks.length - 1));
      e.preventDefault();
    } else if (e.key === "Escape") setActive(null);
  };

  return (
    <div ref={ref} className="relative" style={{ height: H }}>
      {width > 0 && (
        <svg
          width={width}
          height={H}
          role="img"
          tabIndex={0}
          aria-label={`Clipuri pe săptămână, de la ${fmtDay(domain.t0)}: ${weeks.join(", ")}. ${count(empty, "săptămână goală", "săptămâni goale")}.`}
          className="block rounded-sm"
          onKeyDown={onKey}
          onBlur={() => setActive(null)}
          onPointerLeave={(e) => e.pointerType !== "touch" && setActive(null)}
        >
          <line x1={x0} x2={width} y1={H - bottom + 0.5} y2={H - bottom + 0.5} stroke="var(--color-line)" />
          {weeks.map((n, i) => {
            const h = n ? Math.max(3, (n / max) * (H - top - bottom)) : 0;
            const x = x0 + slot * i + (slot - bar) / 2;
            const y = H - bottom - h;
            const r = Math.min(4, h);
            return (
              <g key={i} onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)}>
                <rect x={x0 + slot * i} y={0} width={slot} height={H} fill="transparent" />
                {n > 0 && (
                  <path
                    d={`M${x},${y + h}V${y + r}q0,${-r} ${r},${-r}h${bar - 2 * r}q${r},0 ${r},${r}V${y + h}Z`}
                    fill="var(--color-cobalt)"
                    opacity={active === i ? 1 : active != null || (i === 0 && domain.partial) ? 0.45 : 1}
                  />
                )}
                <text x={x + bar / 2} y={y - 6} textAnchor="middle" className={`text-[12px] tabular-nums ${n ? "fill-ink" : "fill-muted"}`}>{n}</text>
              </g>
            );
          })}
          {timeTicks(domain, !compact && slot * weeks.length > 420).map((t) => {
            const x = x0 + ((t.t - domain.t0) / (domain.t1 - domain.t0)) * slot * weeks.length;
            return x > width - 18 || x < x0 + 14 ? null : (
              <text key={t.t} x={x} y={H - 6} textAnchor="middle" className="fill-muted text-[12px]">{t.label}</text>
            );
          })}
        </svg>
      )}
      {active != null && (
        <div
          className="pointer-events-none absolute z-20 w-max -translate-x-1/2 rounded-lg bg-white px-3 py-2 text-xs text-muted shadow-pop ring-1 ring-line"
          style={{ left: clamp(x0 + slot * (active + 0.5), 74, width - 74), top: Math.max(-40, H - bottom - (weeks[active] / max) * (H - top - bottom) - 72) }}
        >
          <b className="block text-sm font-semibold text-ink">{count(weeks[active], "clip", "clipuri")}</b>
          {range(active)}
          {active === 0 && domain.partial && <span className="block">incompletă, primul clip e din {fmtDay(clips[0].t)}</span>}
        </div>
      )}
    </div>
  );
}
