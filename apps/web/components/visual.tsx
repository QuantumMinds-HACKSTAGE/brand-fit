"use client";

// Elementele vizuale comune: avatare generate, sparkline, punctele de flag, inelul de scor, bara segmentată,
// panoul lateral. Fără poze reale: avatarul e generat din handle, mereu același pentru același cont.

import { useEffect, type ReactNode } from "react";
import { scoreColor } from "@/lib/format";

// ---------------------------------------------------------------------------
// Flag-urile verificării de fond (04): fiecare are culoarea lui, aceeași pe tot site-ul

export const FLAG_META: Record<string, { color: string; short: string }> = {
  alcool: { color: "#f59e0b", short: "Alcool" },
  tutun_vape: { color: "#a16207", short: "Tutun" },
  pariuri: { color: "#a855f7", short: "Pariuri" },
  droguri: { color: "#14b8a6", short: "Droguri" },
  violenta: { color: "#ef4444", short: "Violență" },
  continut_sexual: { color: "#ec4899", short: "Sexual" },
  continut_politic: { color: "#6366f1", short: "Politic" },
  controversa: { color: "#f97316", short: "Controverse" },
  gest_obscen: { color: "#be185d", short: "Obscen" },
  simbol_controversat: { color: "#475569", short: "Simboluri" },
};
export const BRIEF_COLOR = "#2e5bff";
export const flagColor = (key: string) => FLAG_META[key]?.color ?? BRIEF_COLOR;
export const FLAG_KEYS = Object.keys(FLAG_META);

// ---------------------------------------------------------------------------
// Avatar

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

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
  const h = hash(handle);
  const a = h % 360;
  const b = (a + 40 + ((h >> 9) % 60)) % 360;
  const muted = state === "external";
  const bg = muted ? "linear-gradient(135deg,#e5e7eb,#cbd5e1)" : `linear-gradient(135deg, hsl(${a} 85% 62%), hsl(${b} 80% 48%))`;
  const ring =
    state === "queued" || state === "processing" ? "outline-2 outline-dashed outline-sky-500 outline-offset-2" : muted ? "ring-1 ring-slate-300" : "ring-2 ring-white";
  return (
    <span className={`relative inline-flex shrink-0 ${className}`} style={{ width: size, height: size }}>
      <span
        className={`flex h-full w-full items-center justify-center rounded-full font-display font-semibold ${muted ? "text-slate-500" : "text-white"} ${ring} ${state === "processing" ? "animate-pulse" : ""}`}
        style={{ background: bg, fontSize: size * 0.38, letterSpacing: "-0.02em" }}
        aria-hidden
      >
        {initials(handle, name)}
      </span>
      {roster && (
        <span
          className="absolute -right-0.5 -bottom-0.5 flex items-center justify-center rounded-full bg-cobalt text-white ring-2 ring-white"
          style={{ width: size * 0.36, height: size * 0.36, fontSize: size * 0.2 }}
          title="în roster"
        >
          ★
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

export function Sparkline({ values, color = "#2e5bff", width = 120, height = 32, className = "" }: { values: number[]; color?: string; width?: number; height?: number; className?: string }) {
  if (values.length < 2) return <svg width={width} height={height} className={className} />;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * width, height - 3 - ((v - min) / span) * (height - 6)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const id = `sg${hash(values.join(","))}`;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={className} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.28" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line}L${width},${height}L0,${height}Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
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
              boxShadow: n ? `0 0 0 2px ${FLAG_META[k].color}33` : `inset 0 0 0 1.5px ${pending ? "#bae6fd" : "#d5dbe7"}`,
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
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#e8ecf4" strokeWidth={stroke} />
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
      <span className="absolute inset-0 flex items-center justify-center font-display font-semibold tabular-nums">{children}</span>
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

// ---------------------------------------------------------------------------
// Panou lateral (formularul de adăugare)

export function Drawer({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  return (
    <div className={`fixed inset-0 z-50 ${open ? "" : "pointer-events-none"}`} aria-hidden={!open}>
      <div className={`absolute inset-0 bg-ink/30 backdrop-blur-[2px] transition-opacity ${open ? "opacity-100" : "opacity-0"}`} onClick={onClose} />
      <aside
        role="dialog"
        aria-modal="true"
        className={`absolute top-0 right-0 flex h-full w-full max-w-[460px] flex-col bg-white shadow-2xl transition-transform duration-300 ${open ? "translate-x-0" : "translate-x-full"}`}
      >
        <header className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="text-xl font-semibold text-ink">{title}</h2>
          <button onClick={onClose} className="rounded-full p-1.5 text-muted hover:bg-canvas hover:text-ink" aria-label="Închide">
            ✕
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-4">{open && children}</div>
      </aside>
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
