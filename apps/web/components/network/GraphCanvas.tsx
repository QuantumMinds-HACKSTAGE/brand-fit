"use client";

// Graful mare: HTML pentru noduri (pozele), SVG pentru muchii. Zoom-ul îndepărtează nodurile fără să mărească textul,
// deci numele rămân lizibile și apar mai multe pe măsură ce se face loc, ca pe o hartă.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { LINK_STYLE, PENALIZING_COLOR } from "@/lib/flags";
import { NodeMark } from "./NodeMark";
import { layout, linkKey, linkWidth, short, textWidth, type Contact, type NetLink, type Network, type Placed } from "./model";

export type Selection = { type: "node"; id: string } | { type: "link"; key: string };
type View = { k: number; x: number; y: number };

const HALO = "0 0 2px #fff, 0 0 2px #fff, 0 0 3px #fff, 0 0 4px #fff";
const MAX_ZOOM = 5;

interface Label {
  id: string;
  text: string;
  x: number;
  y: number;
  w: number;
}
type Box = { x0: number; x1: number; y0: number; y1: number };
const hits = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

export function GraphCanvas({
  net,
  contacts,
  among,
  selected,
  onSelect,
  sheet,
}: {
  net: Network;
  contacts: Contact[];
  among: NetLink[];
  selected: Selection | null;
  onSelect: (s: Selection | null) => void;
  /** pe telefon, foaia cu dovezi acoperă partea de jos, deci nodul ales urcă în partea vizibilă */
  sheet: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ k: 1, x: 0, y: 0 });
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const small = size.w < 640;
  const center = small ? 72 : 104;
  const placed = useMemo(() => (size.w ? layout(contacts, center, size.w, size.h, small) : []), [contacts, center, size, small]);
  useEffect(() => setView({ k: 1, x: 0, y: 0 }), [contacts, size]);

  // --- zoom și deplasare ---
  const clamp = (v: View): View => {
    const k = Math.max(1, Math.min(MAX_ZOOM, v.k));
    const mx = (size.w / 2) * k;
    const my = (size.h / 2) * k;
    return { k, x: Math.max(-mx, Math.min(mx, v.x)), y: Math.max(-my, Math.min(my, v.y)) };
  };
  const zoomAt = (factor: number, px = 0, py = 0) =>
    setView((v) => {
      const k = Math.max(1, Math.min(MAX_ZOOM, v.k * factor));
      const r = k / v.k;
      return clamp({ k, x: px - (px - v.x) * r, y: py - (py - v.y) * r });
    });
  const zoomRef = useRef(zoomAt);
  zoomRef.current = zoomAt;
  useEffect(() => {
    // React pune „wheel” pasiv, iar pagina de dedesubt nu trebuie să deruleze
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomRef.current(Math.exp(-e.deltaY * 0.0016), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef({ moved: 0, pinched: false });
  const local = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
  };
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button > 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (pointers.current.size === 0) drag.current = { moved: 0, pinched: false };
    pointers.current.set(e.pointerId, local(e));
    setMoving(true);
  };
  const onMove = (e: PointerEvent) => {
    const before = pointers.current.get(e.pointerId);
    if (!before) return;
    const now = local(e);
    const others = [...pointers.current].filter(([id]) => id !== e.pointerId);
    pointers.current.set(e.pointerId, now);
    if (others.length) {
      const o = others[0][1];
      drag.current.pinched = true;
      const f = Math.hypot(now.x - o.x, now.y - o.y) / (Math.hypot(before.x - o.x, before.y - o.y) || 1);
      zoomAt(f, (now.x + o.x) / 2, (now.y + o.y) / 2);
      setView((v) => clamp({ ...v, x: v.x + (now.x - before.x) / 2, y: v.y + (now.y - before.y) / 2 }));
      return;
    }
    drag.current.moved += Math.hypot(now.x - before.x, now.y - before.y);
    if (drag.current.moved > 6) setView((v) => clamp({ ...v, x: v.x + now.x - before.x, y: v.y + now.y - before.y }));
  };
  const onUp = (e: PointerEvent) => {
    if (!pointers.current.delete(e.pointerId)) return;
    if (pointers.current.size) return;
    setMoving(false);
    if (e.type === "pointerup" && drag.current.moved <= 6 && !drag.current.pinched) onSelect(pick(local(e)));
  };

  // --- alegerea: cel mai apropiat nod sau cea mai apropiată muchie, nu doar pixelii desenați ---
  const grow = Math.min(1.6, view.k ** 0.35);
  const at = (p: { x: number; y: number }) => ({ x: p.x * view.k, y: p.y * view.k });
  const pos = useMemo(() => new Map(placed.map((p) => [p.node.id, p])), [placed]);

  function pick(pt: { x: number; y: number }): Selection | null {
    const x = pt.x - view.x;
    const y = pt.y - view.y;
    if (Math.hypot(x, y) < (center * grow) / 2) return null;
    let best: { id: string; d: number } | null = null;
    for (const p of placed) {
      const q = at(p);
      const d = Math.hypot(q.x - x, q.y - y) - (p.d * grow) / 2;
      if (d < (small ? 14 : 8) && (!best || d < best.d)) best = { id: p.node.id, d };
    }
    if (best) return { type: "node", id: best.id };
    const label = labels.find((l) => x > l.x && x < l.x + l.w && y > l.y && y < l.y + 18);
    if (label && label.id !== net.center.id) return { type: "node", id: label.id };
    let edge: { s: Selection; d: number } | null = null;
    for (const e of edges) {
      // curba e aproape dreaptă, distanța până la coardă ajunge
      const dx = e.b.x - e.a.x;
      const dy = e.b.y - e.a.y;
      const t = Math.max(0, Math.min(1, ((x - e.m.x) * dx + (y - e.m.y) * dy) / (dx * dx + dy * dy || 1) + 0.5));
      const d = Math.hypot(e.m.x + dx * (t - 0.5) - x, e.m.y + dy * (t - 0.5) - y);
      if (d < (small ? 12 : 7) && (!edge || d < edge.d)) edge = { s: e.target ? { type: "node", id: e.target } : { type: "link", key: e.key }, d };
    }
    return edge?.s ?? null;
  }

  // --- muchiile ---
  const edges = useMemo(() => {
    const o = { x: 0, y: 0 };
    const out = contacts.flatMap((c) => {
      const p = pos.get(c.node.id);
      if (!p) return [];
      const b = at(p);
      return [{ key: linkKey(c.link), link: c.link, target: c.node.id as string | null, a: o, b, m: { x: b.x / 2, y: b.y / 2 }, d: `M0 0L${b.x} ${b.y}` }];
    });
    for (const l of among) {
      const pa = pos.get(l.source);
      const pb = pos.get(l.target);
      if (!pa || !pb) continue;
      const a = at(pa);
      const b = at(pb);
      // ușor curbată spre margine, ca să nu treacă peste influencer
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const r = Math.hypot(mx, my) || 1;
      const bend = Math.hypot(a.x - b.x, a.y - b.y) * 0.22;
      const c = { x: mx + (mx / r) * bend, y: my + (my / r) * bend };
      out.push({ key: linkKey(l), link: l, target: null, a, b, m: { x: (mx + c.x) / 2, y: (my + c.y) / 2 }, d: `M${a.x} ${a.y}Q${c.x} ${c.y} ${b.x} ${b.y}` });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contacts, among, pos, view.k]);

  // --- cine e evidențiat ---
  const focus = useMemo(() => {
    if (!selected) return null;
    const nodes = new Set<string>();
    const links = new Set<string>();
    if (selected.type === "link") {
      links.add(selected.key);
      selected.key.split("|").forEach((id) => nodes.add(id));
    } else {
      nodes.add(selected.id);
      for (const e of edges) {
        if (e.link.source !== selected.id && e.link.target !== selected.id) continue;
        links.add(e.key);
        nodes.add(e.link.source);
        nodes.add(e.link.target);
      }
    }
    return { nodes, links };
  }, [selected, edges]);

  // --- numele: se scriu în ordinea importanței, doar unde nu calcă alt nume sau alt nod ---
  const labels = useMemo(() => {
    const half = (d: number) => (d * grow) / 2;
    const taken: Box[] = placed.map((p) => {
      const q = at(p);
      const r = half(p.d);
      return { x0: q.x - r, x1: q.x + r, y0: q.y - r, y1: q.y + r };
    });
    const rc = half(center);
    taken.push({ x0: -rc, x1: rc, y0: -rc, y1: rc });
    const out: Label[] = [];
    const frame = view.k === 1 ? { x: size.w / 2, y: size.h / 2 } : { x: Infinity, y: Infinity };
    const put = (id: string, text: string, spots: { x: number; y: number }[], w: number, force: boolean) => {
      for (const [i, s] of spots.entries()) {
        const b = { x0: s.x, x1: s.x + w, y0: s.y, y1: s.y + 16 };
        const inside = b.x0 >= -frame.x && b.x1 <= frame.x && b.y0 >= -frame.y && b.y1 <= frame.y;
        if ((inside && !taken.some((t) => hits(b, t))) || (force && i === spots.length - 1)) {
          taken.push(b);
          out.push({ id, text, x: s.x, y: s.y, w });
          return;
        }
      }
    };
    const c = `@${net.center.handle}`;
    put(net.center.id, c, [{ x: -textWidth(c, 14) / 2, y: rc + 4 }], textWidth(c, 14), true);
    const spots = (p: Placed, w: number) => {
      const q = at(p);
      const r = half(p.d) + 5;
      const below = { x: q.x - w / 2, y: q.y + r - 2 };
      const above = { x: q.x - w / 2, y: q.y - r - 15 };
      const right = { x: q.x + r, y: q.y - 8 };
      const left = { x: q.x - r - w, y: q.y - 8 };
      if (p.side === 1) return [right, below, above, left];
      if (p.side === -1) return [left, below, above, right];
      return p.above ? [above, below, right, left] : [below, above, right, left];
    };
    const rank = (p: Placed) => (focus?.nodes.has(p.node.id) ? 0 : p.node.monitored ? 1 : 2);
    for (const p of [...placed].sort((a, b) => rank(a) - rank(b))) {
      const text = short(p.node.handle, 20);
      const w = textWidth(text);
      put(p.node.id, text, spots(p, w), w, selected?.type === "node" && selected.id === p.node.id);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placed, view.k, focus, size, center, net]);

  // nodul ales rămâne în partea neacoperită de foaie
  const selKey = selected ? (selected.type === "node" ? selected.id : selected.key) : null;
  useEffect(() => {
    if (!sheet || !selKey) return;
    const p = pos.get(selKey.split("|").at(-1)!);
    if (!p) return;
    setView((v) => {
      const sy = p.y * v.k + v.y;
      return sy > -size.h * 0.12 ? { ...v, y: v.y - sy - size.h * 0.22 } : v;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selKey, sheet]);

  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (step && contacts.length) {
      const i = selected?.type === "node" ? contacts.findIndex((c) => c.node.id === selected.id) : step > 0 ? -1 : 0;
      onSelect({ type: "node", id: contacts[(i + step + contacts.length) % contacts.length].node.id });
    } else if (e.key === "+" || e.key === "=") zoomAt(1.35);
    else if (e.key === "-") zoomAt(1 / 1.35);
    else if (e.key === "0") setView({ k: 1, x: 0, y: 0 });
    else return;
    e.preventDefault();
  };

  const byLabel = new Map(labels.map((l) => [l.id, l]));
  const changed = view.k !== 1 || view.x !== 0 || view.y !== 0;

  return (
    <div className="relative h-full w-full">
      <div
        ref={box}
        tabIndex={0}
        role="group"
        aria-label={`Graful legăturilor lui ${net.center.handle}. Săgețile trec de la un cont la altul, plus și minus măresc. Lista conține aceleași date.`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onKeyDown={onKey}
        className={`absolute inset-0 touch-none overflow-hidden select-none -outline-offset-2 ${moving ? "cursor-grabbing" : "cursor-grab"}`}
      >
        <div className={`absolute top-1/2 left-1/2 ${moving ? "" : "transition-transform duration-200"}`} style={{ transform: `translate(${view.x}px, ${view.y}px)` }}>
          <svg width={1} height={1} className="absolute overflow-visible" aria-hidden>
            {edges.map((e) => {
              const s = LINK_STYLE[e.link.kind];
              const on = focus?.links.has(e.key);
              return (
                <path
                  key={e.key}
                  d={e.d}
                  fill="none"
                  stroke={e.link.penalizing ? PENALIZING_COLOR : s.color}
                  // spițele spre conturile gri sunt cele mai multe: mai subțiri, ca să nu acopere restul
                  strokeWidth={linkWidth(e.link.weight, (small ? 0.75 : 1) * (e.target?.startsWith("@") ? 0.65 : 1)) + (on ? 1 : 0)}
                  strokeDasharray={s.dashed ? "5 5" : undefined}
                  strokeOpacity={focus ? (on ? 1 : 0.1) : e.link.kind === "MENTION" && !e.link.penalizing ? 0.5 : 0.85}
                />
              );
            })}
          </svg>
          {placed.map((p) => {
            const q = at(p);
            const d = p.d * grow;
            const dim = focus && !focus.nodes.has(p.node.id);
            const on = selected?.type === "node" && selected.id === p.node.id;
            return (
              <span
                key={p.node.id}
                className={`absolute rounded-full ring-2 ${on ? "ring-cobalt ring-offset-2" : "ring-white"} ${dim ? "opacity-25" : ""}`}
                style={{ left: q.x - d / 2, top: q.y - d / 2, width: d, height: d }}
              >
                <NodeMark node={p.node} size={d} />
              </span>
            );
          })}
          <span className="absolute rounded-full ring-4 ring-white" style={{ left: (-center * grow) / 2, top: (-center * grow) / 2, width: center * grow, height: center * grow }}>
            <NodeMark node={net.center} size={center * grow} />
          </span>
          {[net.center, ...placed.map((p) => p.node)].map((n) => {
            const l = byLabel.get(n.id);
            if (!l) return null;
            const dim = focus && n.id !== net.center.id && !focus.nodes.has(n.id);
            return (
              <span
                key={n.id}
                className={`pointer-events-none absolute flex items-center whitespace-nowrap ${n.id === net.center.id ? "h-4 text-sm font-semibold text-ink" : n.monitored ? "h-4 text-xs font-medium text-ink" : "h-4 text-xs text-muted"} ${dim ? "opacity-30" : ""}`}
                style={{ left: l.x, top: l.y, width: l.w, justifyContent: labelAlign(l, pos.get(n.id), view.k), textShadow: HALO }}
              >
                {l.text}
              </span>
            );
          })}
        </div>
      </div>

      <div className="absolute top-3 right-3 flex flex-col gap-2">
        <ZoomButton label="Mărește" onClick={() => zoomAt(1.5)} disabled={view.k >= MAX_ZOOM} d="M12 6v12M6 12h12" />
        <ZoomButton label="Micșorează" onClick={() => zoomAt(1 / 1.5)} disabled={view.k <= 1} d="M6 12h12" />
        {changed && <ZoomButton label="Arată tot graful" onClick={() => setView({ k: 1, x: 0, y: 0 })} d="M5 9V5h4M15 5h4v4M19 15v4h-4M9 19H5v-4" />}
      </div>
    </div>
  );
}

/** Numele se lipește de nod, oricât de lat e locul rezervat. */
function labelAlign(l: Label, p: Placed | undefined, k: number) {
  if (!p) return "center";
  const x = p.x * k;
  return l.x > x ? "flex-start" : l.x + l.w < x ? "flex-end" : "center";
}

function ZoomButton({ label, d, ...rest }: { label: string; d: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} {...rest} className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-white text-ink hover:bg-wash disabled:text-line md:h-9 md:w-9">
      <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={d} />
      </svg>
    </button>
  );
}
