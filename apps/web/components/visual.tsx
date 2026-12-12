"use client";

// Elementele vizuale comune: poza de profil, sparkline, punctele de flag, inelul de scor, bara segmentată.

import { useState, type ReactNode } from "react";
import { categoryLabel, TONE_HEX } from "@/lib/flags";
import { scoreColor } from "@/lib/format";
import { avatarUrl } from "@/lib/media";

// ---------------------------------------------------------------------------
// Flag-urile verificării de fond (04). Culoarea spune „găsit”, nu categoria: numele stă mereu lângă ea

export const FLAG_META: Record<string, { color: string; short: string }> = {
  ...Object.fromEntries(
  ["alcool", "tutun_vape", "pariuri", "droguri", "violenta", "continut_sexual", "continut_politic", "controversa", "gest_obscen", "simbol_controversat"].map((k) => [
    k,
    { color: TONE_HEX.solid, short: categoryLabel(k) },
  ]),
  ),
  // promovarea comercială e o informație pentru brand, nu un semnal de alarmă
  promovare: { color: "#2f5bea", short: "Promovare" },
};
export const BRIEF_COLOR = "#2f5bea";
export const flagColor = (key: string) => FLAG_META[key]?.color ?? BRIEF_COLOR;
export const FLAG_KEYS = Object.keys(FLAG_META);

// ---------------------------------------------------------------------------
// Avatar

function initials(handle: string, name?: string | null) {
  const src = (name || handle.replace(/^mock\./, "")).replace(/[^\p{L}\p{N} ._-]/gu, "");
  const parts = src.split(/[ ._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[1][0] : (parts[0]?.[1] ?? ""))).toUpperCase();
}

export type AvatarState = "analyzed" | "queued" | "processing" | "external";

export function Avatar({
  handle,
  name,
  size = 40,
  state = "analyzed",
  roster,
  className = "",
}: {
  handle: string;
  name?: string | null;
  size?: number;
  state?: AvatarState;
  roster?: boolean;
  className?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  // conturile neurmărite nu au poză la noi; nici nu o cerem
  const src = state === "external" || failed === handle ? null : avatarUrl(handle);
  const ring = state === "queued" || state === "processing" ? "outline-2 outline-dashed outline-cobalt outline-offset-2" : "";
  return (
    <span className={`relative inline-flex shrink-0 ${className}`} style={{ width: size, height: size }}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" width={size} height={size} loading="lazy" onError={() => setFailed(handle)} className={`h-full w-full rounded-full bg-wash object-cover ${ring}`} />
      ) : (
        <span className={`flex h-full w-full items-center justify-center rounded-full bg-line font-medium text-muted ${ring}`} style={{ fontSize: size * 0.36 }} aria-hidden>
          {initials(handle, name)}
        </span>
      )}
      {roster && (
        <span
          className="absolute -right-0.5 -bottom-0.5 flex items-center justify-center rounded-full bg-cobalt text-white ring-2 ring-white"
          style={{ width: size * 0.34, height: size * 0.34 }}
          role="img"
          aria-label="în roster"
          title="în roster"
        >
          <svg viewBox="0 0 12 12" width="70%" height="70%" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m3 6.2 2.200 2.200L9.200 4" />
          </svg>
        </span>
      )}
    </span>
  );
}

export function AvatarStack({ people, size = 26, max = 5 }: { people: { handle: string; displayName?: string | null }[]; size?: number; max?: number }) {
  return (
    <span className="flex items-center">
      {people.slice(0, max).map((p, i) => (
        <span key={p.handle} style={{ marginLeft: i ? -size * 0.3 : 0 }} title={`@${p.handle}`}>
          <Avatar handle={p.handle} name={p.displayName} size={size} />
        </span>
      ))}
      {people.length > max && <span className="ml-1 text-xs text-muted">+{people.length - max}</span>}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Sparkline

export function Sparkline({ values, color = "#2f5bea", width = 120, height = 32, className = "" }: { values: number[]; color?: string; width?: number; height?: number; className?: string }) {
  if (values.length < 2) return <svg width={width} height={height} className={className} />;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * width, height - 3 - ((v - min) / span) * (height - 6)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={className} aria-hidden>
      <path d={`${line}L${width},${height}L0,${height}Z`} fill={color} fillOpacity="0.08" />
      <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={pts.at(-1)![0]} cy={pts.at(-1)![1]} r="2.6" fill={color} />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Punctele de flag: câte un punct per flag standard, aprins în culoarea lui când e găsit

export function FlagDots({ found, pending, size = 9 }: { found: Map<string, number> | null; pending?: boolean; size?: number }) {
  return (
    <span className="inline-flex items-center gap-[3px]" aria-label={pending ? "verificare în așteptare" : `${found?.size ?? 0} flag-uri găsite`}>
      {FLAG_KEYS.map((k) => {
        const n = found?.get(k) ?? 0;
        return (
          <span
            key={k}
            title={pending ? `${FLAG_META[k].short}: în așteptare` : n ? `${FLAG_META[k].short}: ${n} clipuri` : `${FLAG_META[k].short}: negăsit`}
            className="rounded-full"
            style={{
              width: size,
              height: size,
              background: n ? FLAG_META[k].color : "transparent",
              boxShadow: n ? undefined : `inset 0 0 0 1.5px var(--color-line)`,
            }}
          />
        );
      })}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Inel de scor 0–1

export function Ring({ value, size = 56, stroke = 6, color, children }: { value: number | null | undefined; size?: number; stroke?: number; color?: string; children?: ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value ?? 0));
  return (
    <span className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-line)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color ?? scoreColor(value)}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${c * v} ${c}`}
          className="transition-all duration-700"
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center font-semibold tabular-nums">{children}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Bară segmentată (de exemplu stările conturilor)

export function SegmentBar({ segments, height = 10 }: { segments: { key: string; value: number; color: string; label: string }[]; height?: number }) {
  const total = segments.reduce((s, x) => s + x.value, 0) || 1;
  return (
    <div className="flex w-full gap-[3px] overflow-hidden rounded-full" style={{ height }}>
      {segments
        .filter((s) => s.value > 0)
        .map((s) => (
          <div key={s.key} title={`${s.label}: ${s.value}`} style={{ width: `${(s.value / total) * 100}%`, background: s.color }} className="h-full first:rounded-l-full last:rounded-r-full" />
        ))}
    </div>
  );
}

/** Flag-urile găsite dintr-o verificare de fond, ca hartă cheie → număr de clipuri. */
export function foundFlags(check: { status: string; items: { key: string; search?: { status: string; matches: unknown[] } | null }[] } | null | undefined) {
  if (!check || check.status === "PENDING") return null;
  const m = new Map<string, number>();
  for (const i of check.items) if (i.search && i.search.status !== "DECLINED" && i.search.matches.length) m.set(i.key, i.search.matches.length);
  return m;
}
