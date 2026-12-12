"use client";

import { LINK_STYLE, PENALIZING_COLOR } from "@/lib/flags";
import { NodeMark } from "./NodeMark";
import { linkWidth, short, summary, textWidth, type Contact, type Network } from "./model";

const W = 328;
const H = 300;
const CENTER = 76;
const LABEL = 11;
const MID = H / 2;

/** Cele mai puternice legături, pe o elipsă în jurul influencerului. Loc fix pentru fiecare, deci numele nu se calcă. */
function place(contacts: Contact[]) {
  // pozele alternează cu cercurile gri, ca greutatea vizuală să fie împărțită
  const mon = contacts.filter((c) => c.node.monitored);
  const rest = contacts.filter((c) => !c.node.monitored);
  const order: Contact[] = [];
  const step = rest.length ? Math.max(1, Math.round(contacts.length / Math.max(1, mon.length))) : 1;
  while (mon.length || rest.length) {
    if (mon.length && (order.length % step === 0 || !rest.length)) order.push(mon.shift()!);
    else order.push(rest.shift()!);
  }
  const n = order.length;
  return order.map((c, i) => {
    const a = -Math.PI / 2 + ((i + (n % 2 ? 0 : 0.5)) / n) * 2 * Math.PI;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    // superelipsă: colțurile cadrului sunt folosite, iar numele vecine ajung pe rânduri diferite
    const r = 1 / (Math.abs(cos) ** 2.8 + Math.abs(sin) ** 2.8) ** (1 / 2.8);
    const few = n <= 5 ? 0.86 : 1;
    return { ...c, d: c.node.monitored ? 44 : 28, x: W / 2 + cos * r * 124 * few, y: MID + sin * r * 108 * few };
  });
}

export function NetworkPreview({ net, onOpen }: { net: Network; onOpen: () => void }) {
  const direct = net.contacts.filter((c) => c.link.kind !== "SOUND");
  // întâi cu cine a avut de-a face; sunetele comune doar când nu există altceva
  const list = (direct.length ? direct : net.contacts).slice(0, 10);
  const nodes = place(list);
  const words = summary(net);
  return (
    <button type="button" onClick={onOpen} aria-haspopup="dialog" aria-label={`Deschide graful legăturilor. ${words}`} className="group block w-full text-left">
      <span className="flex justify-center overflow-hidden rounded-2xl bg-wash transition-colors group-hover:bg-line/70" aria-hidden>
        <span className="relative block shrink-0" style={{ width: W, height: H }}>
          <svg width={W} height={H} className="absolute inset-0">
            {nodes.map(({ node, link, x, y }) => (
              <line
                key={node.id}
                x1={W / 2}
                y1={MID}
                x2={x}
                y2={y}
                stroke={link.penalizing ? PENALIZING_COLOR : LINK_STYLE[link.kind].color}
                strokeWidth={linkWidth(link.weight, 0.8)}
                strokeDasharray={LINK_STYLE[link.kind].dashed ? "4 4" : undefined}
                strokeOpacity={0.75}
              />
            ))}
          </svg>
          {nodes.map(({ node, d, x, y }) => {
            const label = short(node.handle, LABEL);
            const half = textWidth(label) / 2;
            return (
              <span key={node.id}>
                <span className="absolute rounded-full ring-2 ring-wash" style={{ left: x - d / 2, top: y - d / 2, width: d, height: d }}>
                  <NodeMark node={node} size={d} />
                </span>
                <span
                  className={`absolute -translate-x-1/2 text-xs leading-4 whitespace-nowrap ${node.monitored ? "font-medium text-ink" : "text-muted"}`}
                  // sus numele stă deasupra pozei, jos dedesubt: linia spre centru nu trece prin el
                  style={{ left: Math.max(half, Math.min(W - half, x)), top: y < MID - 30 ? y - d / 2 - 17 : y + d / 2 + 1, textShadow: HALO }}
                >
                  {label}
                </span>
              </span>
            );
          })}
          <span className="absolute rounded-full ring-4 ring-wash" style={{ left: W / 2 - CENTER / 2, top: MID - CENTER / 2, width: CENTER, height: CENTER }}>
            <NodeMark node={net.center} size={CENTER} />
          </span>
        </span>
      </span>
      <span className="mt-3 block text-sm text-ink" aria-hidden>
        {words}
      </span>
      <span className="mt-1 flex min-h-11 items-center text-sm font-medium text-cobalt group-hover:underline md:min-h-0" aria-hidden>
        Deschide graful
      </span>
    </button>
  );
}

const HALO = "0 0 3px #f5f6f8, 0 0 3px #f5f6f8, 0 0 2px #f5f6f8, 0 0 2px #f5f6f8";
