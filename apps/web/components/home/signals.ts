// Ce a găsit verificarea de fond la un cont, pe trei trepte: confirmat sau citat, de verificat, informativ.

import type { InfluencersPageQuery } from "@/gql/graphql";
import { FLAG_META } from "@/components/visual";

export type Row = InfluencersPageQuery["influencers"][number];

export interface Signal {
  key: string;
  label: string;
  clips: number; // clipuri cu dovadă
  toCheck: number; // clipuri doar cu o potrivire de cuvinte
}

export interface Signals {
  solid: Signal[];
  check: Signal[];
  promo: Signal | null; // promovarea comercială e o informație, nu un semnal de alarmă
  followed: Signal[]; // întrebările urmărite de om
}

export const PROMO = "promovare";
/** Semnalele cu filtru; promovarea stă la urmă, fiindcă nu e un risc. */
export const SIGNAL_KEYS = [...Object.keys(FLAG_META).filter((k) => k !== PROMO), PROMO];
export const signalLabel = (key: string) => FLAG_META[key]?.short ?? key;

/** null = verificarea nu a rulat încă. */
export function signalsOf(r: Row): Signals | null {
  if (!r.tracked || r.backgroundCheck.status === "PENDING") return null;
  const out: Signals = { solid: [], check: [], promo: null, followed: [] };
  for (const i of r.backgroundCheck.items) {
    if (!i.search || i.search.status === "DECLINED" || !i.search.matches.length) continue;
    const toCheck = i.search.matches.filter((m) => m.evidenceType === "AMBIGUU").length;
    const s: Signal = { key: i.key, label: i.source === "brief" ? i.label : signalLabel(i.key), clips: i.search.matches.length - toCheck, toCheck };
    if (i.source === "brief") out.followed.push(s);
    else if (i.key === PROMO) out.promo = s;
    else (s.clips ? out.solid : out.check).push(s);
  }
  out.solid.sort((a, b) => b.clips - a.clips);
  out.check.sort((a, b) => b.toCheck - a.toCheck);
  return out;
}

export const findSignal = (s: Signals | null, key: string) => (s ? ([...s.solid, ...s.check, ...(s.promo ? [s.promo] : [])].find((x) => x.key === key) ?? null) : null);

/** „1 clip”, „5 clipuri”, „20 de clipuri”. */
export function count(n: number, one: string, many: string) {
  if (n === 1) return `1 ${one}`;
  const r = n % 100;
  return `${n.toLocaleString("ro-RO")} ${n > 0 && (r === 0 || r >= 20) ? "de " : ""}${many}`;
}
export const clips = (n: number) => count(n, "clip", "clipuri");

/** „Alcool, politică și încă 2”: prima etichetă cu majusculă, restul cu literă mică. */
export function joinLabels(list: Signal[], max = 3) {
  const shown = list.slice(0, list.length === max + 1 ? max + 1 : max).map((s, i) => (i ? s.label.charAt(0).toLowerCase() + s.label.slice(1) : s.label));
  const rest = list.length - shown.length;
  return shown.join(", ") + (rest > 0 ? ` și\u00a0încă\u00a0${rest}` : "");
}

/** „Alcool în 7 clipuri, tutun în 3 și încă 2”: cifra arată cât e de mult, nu doar că există. */
export function joinCounts(list: Signal[], max = 2) {
  const n = list.length === max + 1 ? max + 1 : max;
  const text = list
    .slice(0, n)
    .map((s, i) => (i ? `${s.label.charAt(0).toLowerCase()}${s.label.slice(1)} în\u00a0${s.clips}` : `${s.label} în ${clips(s.clips)}`))
    .join(", ");
  return text + (list.length > n ? ` și\u00a0încă\u00a0${list.length - n}` : "");
}

/** Căutarea nu ține cont de diacritice: „tibulca” îl găsește pe Țibulcă. */
export const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
