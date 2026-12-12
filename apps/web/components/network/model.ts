// Modelul rețelei unui influencer: numărătorile în cuvinte și așezarea nodurilor.
// Așezarea e deterministă: aceeași rețea arată la fel de fiecare dată și nu există un „layout” de așteptat.

import type { CreatorNetworkQuery } from "@/gql/graphql";

type Inf = NonNullable<CreatorNetworkQuery["influencer"]>;
export type NetNode = Inf["network"]["nodes"][number];
export type NetLink = Inf["network"]["links"][number];
export type Kind = NetLink["kind"];

export const KINDS: Kind[] = ["COLLABORATION", "MENTION", "SOUND"];
const KIND_RANK: Record<string, number> = { COLLABORATION: 0, MENTION: 1, SOUND: 2 };

/** Un cont legat direct de influencer, cu legătura lui. */
export interface Contact {
  node: NetNode;
  link: NetLink;
}

export interface Network {
  center: NetNode;
  byId: Map<string, NetNode>;
  /** legăturile directe, cele mai puternice întâi */
  contacts: Contact[];
  /** legăturile dintre ceilalți */
  among: NetLink[];
  counts: Record<Kind, number>;
  unmonitored: number;
  /** conturi neurmărite care există, dar nu au încăput în listă */
  hidden: number;
}

export const linkKey = (l: { source: string; target: string }) => `${l.source}|${l.target}`;
const contactsIn = (l: NetLink) => l.collaborations + l.mentions;

export function buildNetwork(inf: Inf): Network {
  const byId = new Map(inf.network.nodes.map((n) => [n.id, n]));
  const center = byId.get(inf.id) ?? { id: inf.id, handle: inf.handle, displayName: inf.displayName, monitored: true, followers: null };
  const contacts: Contact[] = [];
  const among: NetLink[] = [];
  for (const link of inf.network.links) {
    const other = link.source === inf.id ? link.target : link.target === inf.id ? link.source : null;
    const node = other ? byId.get(other) : undefined;
    if (node) contacts.push({ node, link });
    else if (!other) among.push(link);
  }
  contacts.sort(
    (a, b) =>
      KIND_RANK[a.link.kind] - KIND_RANK[b.link.kind] ||
      contactsIn(b.link) - contactsIn(a.link) ||
      b.link.sharedSounds - a.link.sharedSounds ||
      b.link.weight - a.link.weight ||
      a.node.handle.localeCompare(b.node.handle),
  );
  const shown = contacts.filter((c) => !c.node.monitored).length;
  const hidden = Math.max(0, inf.network.unmonitoredTotal - shown);
  const counts = { COLLABORATION: 0, MENTION: hidden, SOUND: 0 } as Record<Kind, number>;
  for (const c of contacts) counts[c.link.kind]++;
  return { center, byId, contacts, among, counts, unmonitored: shown + hidden, hidden };
}

/** Numeralul românesc: „1 clip”, „4 clipuri”, „34 de clipuri”. */
export function plural(n: number, one: string, many: string) {
  if (n === 1) return `1 ${one}`;
  const r = n % 100;
  return `${n.toLocaleString("ro-RO")} ${n !== 0 && (r === 0 || r >= 20) ? "de " : ""}${many}`;
}

/** Rețeaua într-o frază, fără culori: „2 colaborări directe, mențiuni cu 41 de conturi; 40 de conturi neurmărite”. */
export function summary(net: Network) {
  const { COLLABORATION: c, MENTION: m, SOUND: s } = net.counts;
  const parts: string[] = [];
  if (c) parts.push(plural(c, "colaborare directă", "colaborări directe"));
  if (m) parts.push(`mențiuni cu ${plural(m, "cont", "conturi")}`);
  if (!parts.length) return s ? `Nicio colaborare sau mențiune găsită. Doar sunete comune cu ${plural(s, "cont", "conturi")}.` : "Nicio legătură găsită cu alte conturi.";
  const text = parts.join(", ");
  const all = net.unmonitored > 1 && net.unmonitored === c + m;
  const tail = all ? ", toate neurmărite" : net.unmonitored ? `; ${plural(net.unmonitored, "cont neurmărit", "conturi neurmărite")} de noi` : "";
  return `${text[0].toUpperCase()}${text.slice(1)}${tail}.`;
}

/** Ce spune o legătură, pe scurt: „2 colaborări, 5 mențiuni”. */
export function linkWords(l: NetLink) {
  const parts: string[] = [];
  if (l.collaborations) parts.push(plural(l.collaborations, "colaborare", "colaborări"));
  if (l.mentions) parts.push(plural(l.mentions, "mențiune", "mențiuni"));
  if (!parts.length && l.sharedSounds) parts.push(plural(l.sharedSounds, "sunet comun", "sunete comune"));
  return parts.join(", ");
}

/** Grosimea muchiei = ponderea, adică recența ultimului clip (plan-graf). */
export const linkWidth = (weight: number, scale = 1) => (1.25 + 4 * Math.max(0, Math.min(1, weight)) ** 1.5) * scale;

/** Diametrul unui nod: logaritmul urmăritorilor (06). Un cont neurmărit nu are cifra la noi, deci e mereu mic. */
export function nodeSize(n: NetNode, small: boolean) {
  if (!n.monitored) return small ? 20 : 22;
  const d = 34 + (Math.log10(Math.max(1e4, n.followers ?? 1e4)) - 4) * 11;
  return Math.round(Math.min(62, d) * (small ? 0.85 : 1));
}

export interface Placed {
  node: NetNode;
  x: number;
  y: number;
  d: number;
  /** în ce parte a nodului stă numele, dacă încape */
  side: -1 | 0 | 1;
  /** numele stă deasupra la nodurile de sus, ca linia spre centru să nu treacă prin el */
  above?: boolean;
}

/** Un inel: noduri la distanțe verticale egale pe stânga și pe dreapta, ca numele scrise în afară să nu se calce. */
function ring(nodes: { node: NetNode; d: number }[], rx: number, ry: number): Placed[] {
  const right = nodes.filter((_, i) => i % 2 === 0);
  const left = nodes.filter((_, i) => i % 2 === 1);
  const put = (list: typeof nodes, dir: 1 | -1) => {
    const total = list.reduce((s, x) => s + x.d, 0) || 1;
    let acc = 0;
    return list.map(({ node, d }) => {
      const t = ((acc + d / 2) / total) * 2 - 1;
      acc += d;
      // superelipsă: mai plină decât elipsa, deci mai mult loc între spițe la capete
      return { node, d, x: dir * rx * (1 - Math.abs(t) ** 2.6) ** (1 / 2.6), y: t * ry, side: dir };
    });
  };
  return [...put(right, 1), ...put(left, -1)];
}

/** Depărtează cutiile care se ating (poză plus nume), fără să scoată nimic din cadru. */
function relax(items: Placed[], box: (p: Placed) => { w: number; h: number; dy: number }, center: number, hw: number, hh: number) {
  const b = items.map(box);
  for (let step = 0; step < 220; step++) {
    let moved = false;
    for (let i = 0; i < items.length; i++) {
      const a = items[i];
      for (let j = i + 1; j < items.length; j++) {
        const c = items[j];
        const ox = (b[i].w + b[j].w) / 2 - Math.abs(a.x - c.x);
        const oy = (b[i].h + b[j].h) / 2 - Math.abs(a.y + b[i].dy - c.y - b[j].dy);
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        if (ox < oy) {
          const s = (a.x <= c.x ? -1 : 1) * ox * 0.3;
          a.x += s;
          c.x -= s;
        } else {
          const s = (a.y + b[i].dy <= c.y + b[j].dy ? -1 : 1) * oy * 0.3;
          a.y += s;
          c.y -= s;
        }
      }
      // loc liber în jurul influencerului
      const r = Math.hypot(a.x, a.y) || 1;
      const min = center / 2 + Math.max(b[i].h, a.d) / 2 + 14;
      if (r < min) {
        a.x *= min / r;
        a.y *= min / r;
        moved = true;
      }
      a.x = Math.max(-hw + b[i].w / 2, Math.min(hw - b[i].w / 2, a.x));
      a.y = Math.max(-hh + b[i].h / 2 - b[i].dy, Math.min(hh - b[i].h / 2 - b[i].dy, a.y));
    }
    if (!moved) break;
  }
  return items;
}

/** Lățimea aproximativă a unui nume în Poppins 500. */
export const textWidth = (s: string, size = 12) => s.length * size * 0.6 + 4;
export const short = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** Conturile urmărite stau pe inelul din interior, cu poză; cele neurmărite pe conturul gri din afară. */
export function layout(contacts: Contact[], center: number, w: number, h: number, small: boolean): Placed[] {
  const sized = contacts.map((c) => ({ node: c.node, d: nodeSize(c.node, small) }));
  const inner = sized.filter((x) => x.node.monitored);
  const outer = sized.filter((x) => !x.node.monitored);
  const side = small ? 18 : Math.min(150, 16 + Math.max(0, ...outer.map((x) => textWidth(short(x.node.handle, 20)))));
  const rx = w / 2 - side - 14;
  const ry = h / 2 - 20;
  const out = ring(outer, rx, ry);

  const alone = outer.length === 0;
  const many = inner.length > 9;
  // cu multe conturi pe interior, două cercuri decalate în loc de unul înghesuit
  const k = alone ? 0.78 : many ? 0.56 : 0.5;
  const placed = inner.map(({ node, d }, i): Placed => {
    const a = -Math.PI / 2 + (i / inner.length) * 2 * Math.PI;
    const f = many ? (i % 2 ? k * 1.22 : k * 0.74) : k;
    return { node, d, x: Math.cos(a) * (w / 2 - 40) * f, y: Math.sin(a) * (h / 2 - 40) * f, side: 0, above: Math.sin(a) < -0.3 };
  });
  relax(
    placed,
    (p) => ({ w: Math.max(p.d, textWidth(short(p.node.handle, 18))) + 8, h: p.d + 24, dy: p.above ? -8 : 8 }),
    center,
    alone ? w / 2 : rx - 8,
    h / 2 - 6,
  );
  return [...placed, ...out];
}

/** Câmpurile de care are nevoie fereastra despre clip: de la cine e, luat din adresa TikTok. */
export const clipAuthor = (url: string) => /tiktok\.com\/@([^/]+)/.exec(url)?.[1] ?? null;
export const profileUrl = (handle: string) => `https://www.tiktok.com/@${encodeURIComponent(handle)}`;
