"use client";

// Linia timpului: tot clipul, cu intervalul fiecărui semnal. Pe ecran mare fiecare categorie are rândul ei; pe telefon
// toate stau pe o singură linie, mai înaltă, ca să încapă sub clipul fixat sus.

import { useRef, useState, type PointerEvent } from "react";
import { categoryLabel, flagTone, fmtTime, type FlagTone } from "@/lib/flags";
import { endOf, flagName, interval, type Flag } from "./lib";
import type { Player } from "./usePlayer";

const clock = (t: number) => fmtTime(Math.floor(t));

const MARK: Record<FlagTone, string> = {
  solid: "bg-flag",
  check: "bg-check-soft ring-[1.5px] ring-check-fill ring-inset",
  info: "bg-[#a9aebb]",
};

export function Timeline({ flags, player: p, variant }: { flags: Flag[]; player: Player; variant: "rows" | "single" }) {
  const area = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<Flag | null>(null);
  const rows = variant === "rows";
  const total = p.duration;
  const timed = flags.filter((f) => f.start != null && f.start <= total);
  const untimed = flags.length - timed.length;
  const cats = [...new Set(timed.map((f) => f.category))];
  if (!(total > 0)) return null;

  const pct = (t: number) => Math.min(100, (t / total) * 100);
  const at = (e: PointerEvent) => {
    const r = area.current!.getBoundingClientRect();
    const t = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * total;
    // semnalul de sub deget: pe rândul lui când sunt rânduri, altfel cel mai apropiat, în 10 px
    const slop = (10 / r.width) * total;
    const row = rows ? cats[Math.floor((e.clientY - r.top - 20) / 18)] : null;
    const near = timed
      .filter((f) => (rows ? f.category === row : true) && t >= f.start! - slop && t <= endOf(f) + slop)
      .sort((a, b) => Math.abs(a.start! - t) - Math.abs(b.start! - t))[0];
    return { t, near: near ?? null };
  };
  const move = (e: PointerEvent) => {
    const { t, near } = at(e);
    setHover(near);
    if (e.buttons && e.type === "pointermove" && area.current!.hasPointerCapture(e.pointerId)) p.seek(Math.min(t, total - 0.1));
  };

  const mark = (f: Flag, className: string) => {
    const left = pct(f.start!);
    return <span key={f.id} className={`absolute min-w-1.5 rounded-[3px] ${MARK[flagTone(f)]} ${className} ${hover === f ? "brightness-90" : ""}`} style={{ left: `min(${left}%, calc(100% - 6px))`, width: `${Math.max(0, pct(endOf(f)) - left)}%` }} />;
  };

  const current = hover ?? timed.find((f) => p.started && p.time >= f.start! - 0.3 && p.time <= endOf(f) + 0.3) ?? null;

  return (
    <div className="w-full select-none">
      <div className="flex gap-3">
        {rows && (
          <div className="shrink-0 text-xs text-muted">
            <p className="h-5 leading-5 whitespace-nowrap tabular-nums">
              <span className="font-medium text-ink">{clock(p.time)}</span> / {clock(total)}
            </p>
            {cats.map((c) => (
              <p key={c} className="h-[18px] max-w-24 truncate text-[11px] leading-[18px]" title={categoryLabel(c)}>
                {categoryLabel(c)}
              </p>
            ))}
          </div>
        )}
        <div
          ref={area}
          role="slider"
          tabIndex={0}
          aria-label="Poziția în clip"
          aria-valuemin={0}
          aria-valuemax={Math.round(total)}
          aria-valuenow={Math.round(p.time)}
          aria-valuetext={`${clock(p.time)} din ${clock(total)}${current ? `. ${flagName(current)}` : ""}`}
          onPointerDown={(e) => {
            const { t, near } = at(e);
            e.currentTarget.setPointerCapture(e.pointerId);
            p.seek(near ? near.start! : Math.min(t, total - 0.1));
          }}
          onPointerMove={move}
          onPointerLeave={() => setHover(null)}
          onPointerUp={(e) => e.pointerType !== "mouse" && setHover(null)}
          onKeyDown={(e) => {
            const step = { ArrowLeft: -2, ArrowRight: 2, PageDown: -10, PageUp: 10 }[e.key];
            if (step) p.seek(Math.max(0, Math.min(total - 0.1, p.time + step)));
            else if (e.key === "Home") p.seek(0);
            else if (e.key === " " || e.key === "Enter") p.toggle();
            else return;
            e.preventDefault();
          }}
          className={`relative min-w-0 flex-1 cursor-pointer touch-none ${rows ? "" : "h-11"}`}
        >
          <div className={rows ? "relative h-5" : "relative h-full"}>
            <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-line" />
            <span className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-ink" style={{ width: `${pct(p.time)}%` }} />
            {!rows && [...timed].reverse().map((f) => mark(f, "top-1/2 h-4 -translate-y-1/2"))}
          </div>
          {rows &&
            cats.map((c) => (
              <div key={c} className="relative h-[18px]">
                <span className="absolute inset-x-0 top-1/2 h-px bg-line" />
                {timed.filter((f) => f.category === c).reverse().map((f) => mark(f, "top-1/2 h-3 -translate-y-1/2"))}
              </div>
            ))}
          {/* capul de redare trece prin toate rândurile */}
          <span className={`pointer-events-none absolute w-0.5 -translate-x-1/2 rounded-full bg-ink ${rows ? "top-1 bottom-0.5" : "top-2 bottom-2"}`} style={{ left: `${pct(p.time)}%`, boxShadow: "0 0 0 1.5px #fff" }} />
        </div>
      </div>
      {rows && (
        <p className="mt-1 h-8 text-[11px] leading-4 text-muted">
          {current ? (
            <>
              <span className="font-medium text-ink tabular-nums">{interval(current)}</span> {flagName(current)}
            </>
          ) : timed.length ? (
            `Apasă pe un interval ca să sari la el.${untimed ? ` ${untimed === 1 ? "Un semnal nu are" : `${untimed} semnale nu au`} moment exact, vezi lista.` : ""}`
          ) : untimed ? (
            "Semnalele acestui clip nu au moment exact, vezi lista."
          ) : null}
        </p>
      )}
    </div>
  );
}
