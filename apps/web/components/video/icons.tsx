// Pictogramele playerului și steagul de semnal, pe aceeași grilă de 24 ca icons.tsx.
import type { SVGProps } from "react";
import type { FlagTone } from "@/lib/flags";

type P = SVGProps<SVGSVGElement>;
const base = (p: P) => ({ width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, ...p }) as const;

export const PauseIcon = (p: P) => <svg {...base(p)}><path d="M8 5.5v13M16 5.5v13" strokeWidth={3.5} /></svg>;
export const SoundIcon = (p: P) => <svg {...base(p)}><path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500ZM15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a7.800 7.800 0 0 1 0 11" /></svg>;
export const MutedIcon = (p: P) => <svg {...base(p)}><path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500ZM16 9.500l5 5M21 9.500l-5 5" /></svg>;
export const NextFlagIcon = (p: P) => <svg {...base(p)}><path d="M5 20V5h9l-2 3.500 2 3.500H5M15 18h5m0 0-2.500-2.500M20 18l-2.500 2.500" /></svg>;
export const ExpandIcon = (p: P) => <svg {...base(p)}><path d="M14 5h5v5M19 5l-5.500 5.500M10 19H5v-5M5 19l5.500-5.500" /></svg>;
export const ShrinkIcon = (p: P) => <svg {...base(p)}><path d="M19 10h-5V5M14 10l5.500-5.500M5 14h5v5M10 14l-5.500 5.500" /></svg>;

/**
 * Steagul unui semnal. Treapta se vede și din formă, nu doar din culoare: plin = confirmat sau citat exact,
 * contur cu semnul întrebării = de verificat.
 */
export function FlagMark({ tone, size = 24, className = "" }: { tone: FlagTone; size?: number; className?: string }) {
  const solid = tone === "solid";
  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className={`inline-flex shrink-0 items-center justify-center rounded-md ${solid ? "bg-flag text-white" : tone === "check" ? "bg-white text-check ring-2 ring-check-fill ring-inset" : "bg-wash text-muted"} ${className}`}
    >
      <svg width={size * 0.68} height={size * 0.68} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
        {tone === "check" ? (
          <path d="M8 8.500a4 4 0 1 1 6 3.500c-1.300.8-2 1.500-2 3M12 19v.1" />
        ) : (
          <path d="M6 21V4h12.500l-3 4.500 3 4.500H6" fill={solid ? "currentColor" : "none"} />
        )}
      </svg>
    </span>
  );
}
