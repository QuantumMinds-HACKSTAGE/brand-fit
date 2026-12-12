// Scara de timp și de vizualizări, plus numerele în română. Săptămânile sunt ferestre de 7 zile numărate înapoi de azi,
// ca ultima coloană să fie o săptămână întreagă, nu una abia începută.

import { useEffect, useRef, useState } from "react";

export const DAY = 86_400_000;
const WEEK = 7 * DAY;

/** Lățimea reală a graficului: pe telefon îl așezăm altfel, nu îl micșorăm. */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** partial: datele încep abia spre finalul primei săptămâni, deci prima coloană nu se compară cu celelalte. */
export type Domain = { t0: number; t1: number; weeks: number; partial: boolean };

export function timeDomain(firstClip: number): Domain {
  const end = new Date();
  end.setHours(24, 0, 0, 0);
  const t1 = end.getTime();
  const weeks = Math.max(1, Math.ceil((t1 - firstClip) / WEEK));
  const t0 = t1 - weeks * WEEK;
  return { t0, t1, weeks, partial: weeks > 1 && firstClip - t0 > 3 * DAY };
}

const month = new Intl.DateTimeFormat("ro-RO", { month: "short" });
const dayMonth = new Intl.DateTimeFormat("ro-RO", { day: "numeric", month: "short" });
export const fmtDay = (t: number) => dayMonth.format(t);

/** Începutul lunilor, iar când e loc și mijlocul lor. */
export function timeTicks({ t0, t1 }: Domain, wide: boolean) {
  const out: { t: number; label: string }[] = [];
  const d = new Date(t0);
  d.setHours(0, 0, 0, 0);
  for (; d.getTime() < t1; d.setDate(d.getDate() + 1)) {
    const day = d.getDate();
    if (d.getTime() >= t0 && (day === 1 || (wide && day === 15))) out.push({ t: d.getTime(), label: wide ? fmtDay(d.getTime()) : `1 ${month.format(d)}` });
  }
  return out;
}

/** Gradații la 1 și 3 din fiecare putere a lui 10 (sau doar puterile), deci egal depărtate pe scara logaritmică. */
export function logScale(min: number, max: number) {
  const steps: number[] = [];
  for (let e = 0; e <= 9; e++) steps.push(10 ** e, 3 * 10 ** e);
  const lo = Math.max(1, min);
  const a = Math.max(0, steps.filter((s) => s <= lo * 0.98).length - 1);
  let b = steps.findIndex((s) => s >= max * 1.05);
  if (b < 0) b = steps.length - 1;
  if (b - a < 2) b = a + 2;
  const inside = steps.slice(a, b + 1);
  const ticks = inside.length > 7 ? inside.filter((s) => Number.isInteger(Math.log10(s))) : inside;
  const l0 = Math.log10(inside[0]);
  const l1 = Math.log10(inside.at(-1)!);
  return { ticks, at: (v: number) => (Math.log10(Math.max(inside[0], v)) - l0) / (l1 - l0) };
}

export const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** „1 clip”, „7 clipuri”, „50 de clipuri” */
export function count(n: number, one: string, many: string) {
  if (n === 1) return `1 ${one}`;
  const r = n % 100;
  return `${n} ${n !== 0 && (r === 0 || r >= 20) ? "de " : ""}${many}`;
}

export const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
