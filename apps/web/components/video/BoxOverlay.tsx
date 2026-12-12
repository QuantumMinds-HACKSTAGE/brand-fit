// Dreptunghiul detecției, peste clip sau peste un cadru. Părintele are exact proporția imaginii, deci procentele cad la locul lor.

import { categoryLabel, flagTone } from "@/lib/flags";
import type { Flag } from "./lib";

export function BoxOverlay({ flag, label = true }: { flag: Flag; label?: boolean }) {
  if (!flag.box) return null;
  const [x1, y1, x2, y2] = flag.box;
  const solid = flagTone(flag) === "solid";
  // la logo-uri și simboluri numele spune mai mult decât categoria
  const name = solid ? categoryLabel(flag.category) : flag.text;
  return (
    <span
      className={`pointer-events-none absolute rounded-[3px] border-2 ${solid ? "border-flag" : "border-[#8b90a0]"} ${flag.boxApproximate ? "border-dashed" : ""}`}
      // conturul alb din afară ține linia vizibilă pe orice imagine
      style={{ left: `${x1 * 100}%`, top: `${y1 * 100}%`, width: `${(x2 - x1) * 100}%`, height: `${(y2 - y1) * 100}%`, boxShadow: "0 0 0 1px rgb(255 255 255 / 0.75), inset 0 0 0 1px rgb(255 255 255 / 0.45)" }}
    >
      {label && (
        <span className={`absolute ${x1 > 0.55 ? "right-[-2px]" : "left-[-2px]"} ${y1 > 0.07 ? "bottom-full mb-0.5" : "top-0"} max-w-40 truncate rounded-[3px] px-1.5 py-0.5 text-xs font-medium ${solid ? "bg-flag text-white" : "bg-white text-ink"}`}>
          {name}
        </span>
      )}
    </span>
  );
}
