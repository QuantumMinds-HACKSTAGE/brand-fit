import { Avatar } from "@/components/visual";
import { LINK_STYLE, PENALIZING_COLOR, UNMONITORED_COLOR } from "@/lib/flags";
import type { Kind, NetNode } from "./model";

/** Cercul unui cont: poza celor urmăriți, gri pentru ceilalți (nu avem date despre ei). */
export function NodeMark({ node, size }: { node: NetNode; size: number }) {
  if (node.monitored) return <Avatar handle={node.handle} name={node.displayName} size={size} />;
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full" style={{ width: size, height: size, background: UNMONITORED_COLOR }}>
      <svg viewBox="0 0 24 24" className="h-full w-full" fill="#fff">
        <circle cx="12" cy="9.500" r="3.800" />
        <path d="M4.500 22c.5-4.800 3.400-7 7.500-7s7 2.200 7.500 7Z" />
      </svg>
    </span>
  );
}

/** Mostra unei muchii, identică în filtre, listă și panou. */
export function LineKey({ kind, penalizing, width = 18 }: { kind?: Kind; penalizing?: boolean; width?: number }) {
  const s = kind ? LINK_STYLE[kind] : null;
  return (
    <svg width={width} height={8} aria-hidden className="shrink-0">
      <line x1={1.5} x2={width - 1.5} y1={4} y2={4} stroke={penalizing || !s ? PENALIZING_COLOR : s.color} strokeWidth={3} strokeLinecap="round" strokeDasharray={s?.dashed ? "3 5" : undefined} />
    </svg>
  );
}
