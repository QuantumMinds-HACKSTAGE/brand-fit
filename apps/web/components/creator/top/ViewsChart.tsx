"use client";

// Un punct pentru fiecare clip, la data lui. Scara e logaritmică: un clip viral nu le turtește pe celelalte.
// Culoarea arată siguranța semnalului, iar punctul gol pe dinăuntru eticheta de reclamă, ca să nu mai ceară o culoare.
// Rotița mouse-ului mărește axa timpului în jurul cursorului, iar mărit, graficul se trage stânga–dreapta cu mouse-ul
// (axa vizualizărilor rămâne fixă, ca punctele să nu sară).

import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { fmtCount, fmtDate } from "@/lib/format";
import { mediaUrl } from "@/lib/media";
import { TONE_FILL, TONE_TEXT, type Clip, type ClipTone } from "./data";
import { clamp, count, logScale, median, timeTicks, useWidth, type Domain } from "./scale";

const ORDER: ClipTone[] = ["unread", "unknown", "none", "marked", "check", "solid"];
const isSignal = (t: ClipTone) => t === "solid" || t === "check" || t === "marked";
const open = (id: string) => window.open(`/video/${id}`, "_blank", "noopener");

const DAY = 86_400_000;
/** Cel mai scurt interval la care se poate mări: două zile. */
const MIN_SPAN = 2 * DAY;
const dayFmt = new Intl.DateTimeFormat("ro-RO", { day: "numeric", month: "short" });

/** Gradații de timp pentru un interval mărit: zile, săptămâni sau, peste o lună și jumătate, cele obișnuite. */
function zoomTicks(view: Domain, full: Domain, wide: boolean) {
  const span = view.t1 - view.t0;
  if (span > 45 * DAY && view === full) return timeTicks(view, wide);
  const step = span <= 8 * DAY ? DAY : span <= 20 * DAY ? 2 * DAY : span <= 45 * DAY ? 7 * DAY : 14 * DAY;
  const out: { t: number; label: string }[] = [];
  const d = new Date(view.t0);
  d.setHours(0, 0, 0, 0);
  for (let t = d.getTime(); t < view.t1; t += step) if (t >= view.t0) out.push({ t, label: dayFmt.format(t) });
  return wide ? out : out.filter((_, i) => i % 2 === 0);
}

type Placed = Clip & { x: number; y: number };

const Dots = memo(function Dots({ points }: { points: Placed[] }) {
  const dense = points.length > 400;
  const r = dense ? 2.25 : points.length > 110 ? 3.25 : 4.5;
  return (
    <g>
      {points.map((p) => {
        const s = isSignal(p.tone);
        const radius = s ? Math.max(r, dense ? 3.5 : 4.5) : r;
        const fill = TONE_FILL[p.tone];
        return p.ad ? (
          <circle key={p.id} cx={p.x} cy={p.y} r={radius - 0.25} fill="#fff" stroke={fill} strokeWidth={dense ? 1.25 : 1.75} />
        ) : (
          <circle key={p.id} cx={p.x} cy={p.y} r={radius} fill={fill} fillOpacity={s || !dense ? 1 : 0.55} stroke={dense && !s ? "none" : "#fff"} strokeWidth={s || r > 4 ? 1.5 : 1} />
        );
      })}
    </g>
  );
});

export function ViewsChart({ clips, domain }: { clips: Clip[]; domain: Domain }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const compact = width < 560;
  const H = compact ? 232 : 248;
  const m = { top: 14, right: compact ? 4 : 68, bottom: 26, left: 42 };
  const [active, setActive] = useState<number | null>(null);
  const touch = useRef(false);
  // intervalul vizibil; null = tot
  const [zoom, setZoom] = useState<{ t0: number; t1: number } | null>(null);
  const view: Domain = useMemo(() => (zoom ? { ...domain, ...zoom } : domain), [zoom, domain]);
  const area = useRef<HTMLDivElement>(null);

  const med = useMemo(() => median(clips.map((c) => c.views)), [clips]);
  const { points, drawn, ticks, yOf, xOf, top } = useMemo(() => {
    const views = clips.map((c) => c.views);
    const s = logScale(Math.min(...views), Math.max(...views));
    const pad = 6;
    const xOf = (t: number) => m.left + pad + ((t - view.t0) / (view.t1 - view.t0)) * (width - m.left - m.right - pad * 2);
    const yOf = (v: number) => H - m.bottom - s.at(v) * (H - m.top - m.bottom);
    // mărit, rămân doar clipurile din interval
    const points: Placed[] = clips.filter((c) => c.t >= view.t0 && c.t <= view.t1).map((c) => ({ ...c, x: xOf(c.t), y: yOf(c.views) }));
    const drawn = [...points].sort((a, b) => ORDER.indexOf(a.tone) - ORDER.indexOf(b.tone));
    const shown = points.map((p) => p.views);
    return { points, drawn, ticks: s.ticks, yOf, xOf, top: shown.length ? shown.indexOf(Math.max(...shown)) : -1 };
    // marginile și înălțimea depind doar de lățime
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clips, view, width]);

  useEffect(() => setActive(null), [clips.length, view]);

  /** Mărește (factor < 1) sau micșorează intervalul, cu momentul de sub cursor pe loc. */
  const zoomAt = (factor: number, fraction: number) =>
    setZoom((z) => {
      const cur = z ?? domain;
      const full = domain.t1 - domain.t0;
      const span = clamp((cur.t1 - cur.t0) * factor, Math.min(MIN_SPAN, full), full);
      if (span >= full - 1) return null;
      const at = cur.t0 + fraction * (cur.t1 - cur.t0);
      const t0 = clamp(at - fraction * span, domain.t0, domain.t1 - span);
      return { t0, t1: t0 + span };
    });
  // tragerea cu mouse-ul: unde a început, ce interval era atunci și dacă s-a mișcat destul ca să nu fie click
  const drag = useRef<{ x: number; t0: number; t1: number; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const zoomRef = useRef(zoomAt);
  zoomRef.current = zoomAt;

  // rotița: un ascultător nativ, pentru că React îl face pasiv și pagina s-ar derula în loc să mărească
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      const box = el.getBoundingClientRect();
      const plot = width - m.left - m.right;
      const fraction = clamp((e.clientX - box.left - m.left) / plot, 0, 1);
      const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      zoomRef.current(Math.exp(clamp(delta, -300, 300) * 0.0018), fraction);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width]);

  const nearest = (e: PointerEvent, reach: number) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - box.left;
    const py = e.clientY - box.top;
    let best = -1;
    let dist = reach;
    points.forEach((p, i) => {
      // semnalele sunt puține: la distanțe apropiate, ele câștigă
      const d = Math.hypot(p.x - px, p.y - py) - (isSignal(p.tone) ? 3 : 0);
      if (d < dist) [best, dist] = [i, d];
    });
    return best < 0 ? null : best;
  };
  const onDown = (e: PointerEvent) => {
    if (e.pointerType !== "touch" && e.button === 0 && zoom) {
      // altfel browserul începe o selecție de text (datele de pe axă) odată cu tragerea
      e.preventDefault();
      drag.current = { x: e.clientX, t0: zoom.t0, t1: zoom.t1, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    onMove(e);
  };
  const onUp = (e: PointerEvent) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    // click-ul de după o tragere nu deschide clipul
    if (drag.current?.moved) setTimeout(() => (drag.current = null), 0);
    else drag.current = null;
    setDragging(false);
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (d && e.buttons & 1) {
      const dx = e.clientX - d.x;
      if (!d.moved && Math.abs(dx) < 4) return;
      d.moved = true;
      if (!dragging) setDragging(true);
      setActive(null);
      const span = d.t1 - d.t0;
      const t0 = clamp(d.t0 - (dx / (width - m.left - m.right)) * span, domain.t0, domain.t1 - span);
      setZoom({ t0, t1: t0 + span });
      return;
    }
    touch.current = e.pointerType === "touch";
    if (touch.current) {
      const hit = nearest(e, 80);
      if (hit != null) setActive(hit);
    } else setActive(nearest(e, 36));
  };
  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step) setActive((a) => clamp((a ?? (step > 0 ? -1 : points.length)) + step, 0, points.length - 1));
    else if (e.key === "Home") setActive(0);
    else if (e.key === "End") setActive(points.length - 1);
    else if (e.key === "Escape") setActive(null);
    else if (e.key === "+" || e.key === "=") zoomAt(0.6, 0.5);
    else if (e.key === "-" || e.key === "_") zoomAt(1 / 0.6, 0.5);
    else if (e.key === "0") setZoom(null);
    else if ((e.key === "PageUp" || e.key === "PageDown") && zoom) {
      // tastatura: o jumătate de interval înapoi sau înainte
      const span = zoom.t1 - zoom.t0;
      const t0 = clamp(zoom.t0 + (e.key === "PageDown" ? 0.5 : -0.5) * span, domain.t0, domain.t1 - span);
      setZoom({ t0, t1: t0 + span });
    }
    else if (e.key === "Enter" && active != null) open(points[active].id);
    else return;
    e.preventDefault();
  };

  const p = active != null ? points[active] ?? null : null;
  const best = points[top] ?? null;
  const medY = yOf(med);
  const summary = `Vizualizări pe clip, ${count(clips.length, "clip", "clipuri")}. Mediana ${fmtCount(med)}${best ? `, cel mai văzut ${fmtCount(best.views)}` : ""}. Săgețile trec de la un clip la altul, Enter îl deschide; rotița mouse-ului sau + și − măresc axa timpului, iar mărit, graficul se trage cu mouse-ul sau cu PageUp și PageDown; 0 îl readuce întreg.`;

  return (
    <div>
      {zoom && (
        <div className="mb-1 flex items-center justify-end gap-3 text-xs text-muted">
          <span className="tabular-nums">
            {dayFmt.format(zoom.t0)} – {dayFmt.format(zoom.t1)}, {count(points.length, "clip", "clipuri")}
            <span className="max-md:hidden">. Trage graficul ca să te muți în timp</span>
          </span>
          <button onClick={() => setZoom(null)} className="min-h-8 rounded-full bg-wash px-3 font-medium text-ink hover:bg-line">
            Tot intervalul
          </button>
        </div>
      )}
      <div ref={ref} className="relative select-none" style={{ height: H }}>
        {width > 0 && (
          <div
            ref={area}
            role="application"
            aria-label={summary}
            tabIndex={0}
            className="absolute inset-0 rounded-sm"
            style={{ touchAction: "pan-y", cursor: dragging ? "grabbing" : p ? "pointer" : zoom ? "grab" : "default" }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onPointerLeave={() => !touch.current && !drag.current && setActive(null)}
            onClick={() => p && !touch.current && !drag.current?.moved && open(p.id)}
            onKeyDown={onKey}
            onBlur={() => !touch.current && setActive(null)}
          >
            <svg width={width} height={H} aria-hidden className="block">
              {ticks.map((v) => (
                <g key={v}>
                  <line x1={m.left} x2={width - m.right} y1={yOf(v)} y2={yOf(v)} stroke="var(--color-line)" />
                  <text x={m.left - 8} y={yOf(v) + 4} textAnchor="end" className="fill-muted text-[12px] tabular-nums">{fmtCount(v)}</text>
                </g>
              ))}
              <clipPath id="views-plot">
                <rect x={m.left} y={0} width={Math.max(0, width - m.left - m.right)} height={H - m.bottom + 6} />
              </clipPath>
              {zoomTicks(view, domain, !compact).map((t) => {
                const x = xOf(t.t);
                return x > width - m.right - 16 || x < m.left + 8 ? null : (
                  <text key={t.t} x={x} y={H - 6} textAnchor="middle" className="fill-muted text-[12px]">{t.label}</text>
                );
              })}
              <g clipPath="url(#views-plot)">
                <Dots points={drawn} />
              </g>
              {clips.length > 1 && (
                <>
                  <line x1={m.left} x2={width - m.right} y1={medY} y2={medY} stroke="var(--color-ink)" strokeWidth={1.5} strokeDasharray="6 4" opacity={0.65} />
                  {!compact && (
                    <>
                      <text x={width - m.right + 8} y={medY - 1} className="fill-ink text-[12px] font-medium tabular-nums">{fmtCount(med)}</text>
                      <text x={width - m.right + 8} y={medY + 13} className="fill-muted text-[12px]">mediana</text>
                    </>
                  )}
                </>
              )}
              {!p && best && clips.length > 2 && (
                <text
                  x={best.x + (best.x > width - m.right - 50 ? -9 : 9)}
                  y={best.y + 4}
                  textAnchor={best.x > width - m.right - 50 ? "end" : "start"}
                  className="fill-ink text-[12px] font-medium tabular-nums"
                  stroke="#fff"
                  strokeWidth={4}
                  paintOrder="stroke"
                >
                  {fmtCount(best.views)}
                </text>
              )}
              {p && (
                <g>
                  <line x1={p.x} x2={p.x} y1={p.y} y2={H - m.bottom} stroke="var(--color-ink)" opacity={0.25} />
                  <circle cx={p.x} cy={p.y} r={9} fill="none" stroke="var(--color-ink)" strokeWidth={1.5} />
                  <circle cx={p.x} cy={p.y} r={5} fill={p.ad ? "#fff" : TONE_FILL[p.tone]} stroke={p.ad ? TONE_FILL[p.tone] : "#fff"} strokeWidth={p.ad ? 2 : 1.5} />
                </g>
              )}
            </svg>
          </div>
        )}
        {p && !compact && <Tip p={p} width={width} height={H} clickable={touch.current} />}
      </div>

      {/* pe ecran îngust clipul ales stă sub grafic, nu sub deget */}
      {compact && width > 0 && (p ?? best) && (
        <a href={`/video/${(p ?? best)!.id}`} target="_blank" rel="noreferrer" className="mt-2 flex min-h-[84px] items-center gap-3 border-y border-line py-2">
          <ClipInfo p={(p ?? best)!} title={p ? undefined : clips.length > 1 ? "cel mai văzut" : undefined} />
        </a>
      )}
      <span className="sr-only" aria-live="polite">{p ? `${fmtDate(new Date(p.t).toISOString())}, ${fmtCount(p.views)} vizualizări, ${TONE_TEXT[p.tone]}` : ""}</span>

      <Legend clips={clips} med={compact ? med : null} />
    </div>
  );
}

function Tip({ p, width, height, clickable }: { p: Placed; width: number; height: number; clickable: boolean }) {
  const W = 288;
  const left = p.x + 18 + W > width ? p.x - 18 - W : p.x + 18;
  return (
    <a
      href={`/video/${p.id}`}
      target="_blank"
      rel="noreferrer"
      tabIndex={-1}
      className={`absolute z-20 flex gap-3 rounded-lg bg-white p-2 shadow-pop ring-1 ring-line ${clickable ? "" : "pointer-events-none"}`}
      style={{ width: W, left: Math.max(0, left), top: clamp(p.y - 58, -20, height - 116) }}
    >
      <ClipInfo p={p} />
    </a>
  );
}

function ClipInfo({ p, title }: { p: Clip; title?: string }) {
  return (
    <>
      <Cover key={p.id} url={p.coverUrl} />
      <span className="min-w-0 flex-1 self-center text-xs leading-[1.45] text-muted">
        <span className="block text-ink">
          <b className="text-base font-semibold">{fmtCount(p.views)}</b> vizualizări{title && `, ${title}`}
        </span>
        <span className="block">
          {fmtDate(new Date(p.t).toISOString())}
          {p.ad && ", cu etichetă de reclamă"}
        </span>
        {p.caption && <span className="line-clamp-1 md:line-clamp-2">{p.caption}</span>}
        <span className="flex items-center gap-1.5 text-ink">
          <svg width="8" height="8" aria-hidden className="shrink-0"><circle cx="4" cy="4" r="4" fill={TONE_FILL[p.tone]} /></svg>
          {TONE_TEXT[p.tone]}
        </span>
      </span>
    </>
  );
}

export function Cover({ url, className = "h-[84px] w-[52px] md:h-24 md:w-[54px]" }: { url: string | null; className?: string }) {
  const [failed, setFailed] = useState(false);
  const src = mediaUrl(url);
  return (
    <span className={`block shrink-0 overflow-hidden rounded-md bg-wash ${className}`}>
      {src && !failed && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" onError={() => setFailed(true)} className="h-full w-full object-cover" />
      )}
    </span>
  );
}

function Legend({ clips, med }: { clips: Clip[]; med: number | null }) {
  const used = new Set(clips.map((c) => c.tone));
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted md:pl-[42px]">
      {(["solid", "check", "marked", "none", "unread", "unknown"] as ClipTone[])
        .filter((t) => used.has(t))
        .map((t) => (
          <li key={t} className="flex items-center gap-1.5">
            <svg width="9" height="9" aria-hidden><circle cx="4.5" cy="4.5" r="4.5" fill={TONE_FILL[t]} /></svg>
            {TONE_TEXT[t]}
          </li>
        ))}
      {clips.some((c) => c.ad) && (
        <li className="flex items-center gap-1.5">
          <svg width="10" height="10" aria-hidden><circle cx="5" cy="5" r="4" fill="#fff" stroke="#666b78" strokeWidth="1.75" /></svg>
          gol: cu etichetă de reclamă
        </li>
      )}
      {med != null && clips.length > 1 && (
        <li className="flex items-center gap-1.5">
          <svg width="18" height="2" aria-hidden><line x1="0" x2="18" y1="1" y2="1" stroke="#15171c" strokeWidth="1.5" strokeDasharray="6 4" opacity="0.65" /></svg>
          mediana, {fmtCount(med)}
        </li>
      )}
    </ul>
  );
}
