"use client";

// Clipul, cu dreptunghiurile detectorului peste el.
// Cutia ia exact proporția clipului, deci nu apar benzi pe margini și coordonatele 0–1 se pot folosi direct.

import { useState } from "react";
import { PlayIcon } from "@/components/icons";
import { Spinner } from "@/components/ui";
import { mediaUrl } from "@/lib/media";
import { BoxOverlay } from "./BoxOverlay";
import { endOf, type Clip, type Flag } from "./lib";
import type { Player } from "./usePlayer";

/** Detectorul merge cu aproximativ o secundă înainte: fereastra e puțin mai largă decât intervalul lui. */
function boxesAt(flags: Flag[], t: number) {
  const now = flags.filter((f) => f.box && f.start != null && t >= f.start - 0.5 && t <= Math.max(f.end ?? f.start, f.start) + 1.5);
  // două detecții vecine ale aceluiași obiect se suprapun o clipă: rămâne cea mai apropiată
  const best = new Map<string, Flag>();
  const far = (f: Flag) => (t < f.start! ? f.start! - t : Math.max(0, t - endOf({ ...f, end: f.end ?? f.start })));
  for (const f of now) {
    const key = `${f.category}|${f.category === "logo_brand" ? f.text : ""}`;
    const old = best.get(key);
    if (!old || far(f) < far(old)) best.set(key, f);
  }
  return [...best.values()];
}

export function Stage({ clip, player: p, ratio, onRatio }: { clip: Clip; player: Player; ratio: number; onRatio: (r: number) => void }) {
  const cover = mediaUrl(clip.coverUrl);
  const [coverFailed, setCoverFailed] = useState(false);
  const photo = p.mode === "photo";
  const boxes = p.started && p.size ? boxesAt(clip.flags, p.time) : [];
  const busy = p.mode === "preparing" || (p.waiting && p.mode !== "failed");

  return (
    <div className="relative w-[min(100%,calc(var(--h)*var(--r)))] overflow-hidden rounded-lg bg-wash" style={{ aspectRatio: ratio }}>
      {cover && !coverFailed && (
        // coperta stă dedesubt: la fotografii e tot ce avem, iar cât se pregătește clipul ține locul primului cadru
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={cover}
          alt={photo ? (clip.about ?? "Fotografia postată") : ""}
          onError={() => setCoverFailed(true)}
          onLoad={(e) => !p.size && onRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
      {!photo && <video {...p.media} aria-label="Clipul" className={`absolute inset-0 h-full w-full object-contain ${p.started && p.size ? "" : "opacity-0"}`} />}

      {boxes.map((f) => (
        <BoxOverlay key={f.id} flag={f} />
      ))}

      {photo ? (
        <p className="absolute inset-x-2 bottom-2 rounded-md bg-white/95 px-2 py-1 text-xs text-ink">{cover ? "Postare foto, fără clip video." : "Clipul nu poate fi redat aici."}</p>
      ) : p.mode === "failed" ? (
        <div className="absolute inset-x-2 bottom-2 rounded-md bg-white/95 p-2 text-xs text-ink">
          <p>Clipul nu a putut fi redat în acest browser.</p>
          <button onClick={p.retry} className="relative z-10 min-h-11 font-medium text-cobalt md:min-h-0 md:py-1">
            Încearcă din nou
          </button>
        </div>
      ) : (
        <button onClick={p.toggle} aria-label={p.playing ? "Pauză" : "Redă clipul"} className="absolute inset-0 flex items-center justify-center focus-visible:-outline-offset-4">
          {!p.playing && p.mode !== "preparing" && (
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/95 text-ink">{p.waiting ? <Spinner className="h-4 w-4" /> : <PlayIcon width={22} height={22} />}</span>
          )}
          {p.playing && busy && <Spinner className="h-8 w-8 text-white" />}
        </button>
      )}
      {p.mode === "preparing" && (
        <div role="status" className="pointer-events-none absolute inset-x-2 bottom-2 flex items-start gap-2 rounded-md bg-white/95 p-2 text-xs leading-snug text-ink">
          <Spinner className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>
            Se pregătește clipul pentru acest browser<span className="max-md:hidden">. Durează până la un minut, doar prima dată</span>
            {p.waiting && <span className="max-md:hidden">; pornește singur</span>}.
          </span>
        </div>
      )}
    </div>
  );
}
