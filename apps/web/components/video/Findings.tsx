"use client";

// Ce s-a găsit în clip: semnalele, de la cel mai grav, apoi cadrele marcate de detector.

import { useState } from "react";
import { categoryLabel, flagTone } from "@/lib/flags";
import { mediaUrl } from "@/lib/media";
import { BoxOverlay } from "./BoxOverlay";
import { FlagMark } from "./icons";
import { interval, isQuote, pieces, sourceText, termMarks, type Clip, type Flag } from "./lib";
import { MarkedText } from "./MarkedText";

type Seek = (t: number, play?: boolean) => void;

export function Findings({ clip, onSeek }: { clip: Clip; onSeek: Seek }) {
  const real = clip.flags.filter((f) => flagTone(f) !== "info");
  const notes = clip.flags.filter((f) => flagTone(f) === "info" && !f.frameUrl);
  const frames = clip.flags.filter((f) => f.frameUrl);
  return (
    <div className="space-y-4">
      <div>
        <h2 className="sr-only">Semnale</h2>
        <Coverage clip={clip} count={real.length} />
        {real.length > 0 && (
          <ul className="mt-1 divide-y divide-line">
            {real.map((f) => (
              <Finding key={f.id} flag={f} caption={clip.caption} onSeek={onSeek} />
            ))}
          </ul>
        )}
      </div>
      {frames.length > 0 && <Frames flags={frames} onSeek={onSeek} />}
      {notes.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold">Doar informativ</h3>
          <ul className="mt-1 space-y-1 text-xs text-muted">
            {notes.map((f) => (
              <li key={f.id}>
                {categoryLabel(f.category)}: {f.summary ?? f.text}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Cât din clip a fost verificat. „Fără semnale” nu înseamnă „curat” când clipul nu a fost citit. */
function Coverage({ clip, count }: { clip: Clip; count: number }) {
  if (clip.reviewed) return count ? null : <p className="mt-1 text-sm text-muted">Clipul a fost citit integral și nu am găsit semnale.</p>;
  return (
    <p className="mt-1 text-sm text-muted">
      {count ? "Clipul nu a fost încă citit integral: pot exista și alte semnale." : "Clipul nu a fost încă citit integral. Căutarea automată nu a găsit nimic, dar asta nu înseamnă că e în regulă."}
    </p>
  );
}

function Finding({ flag: f, caption, onSeek }: { flag: Flag; caption: string | null; onSeek: Seek }) {
  const tone = flagTone(f);
  const time = interval(f);
  const quote = isQuote(f, caption);
  const body = (
    <>
      <FlagMark tone={tone} size={16} className="mt-0.5" />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className="text-sm font-semibold">{categoryLabel(f.category)}</span>
          {time && <span className="shrink-0 text-xs font-medium text-cobalt tabular-nums group-hover:underline">{time}</span>}
        </span>
        <span className="mt-0.5 block text-[13px] leading-snug break-words text-ink">
          {quote ? "„" : ""}
          <MarkedText parts={pieces(f.text, termMarks(f))} />
          {quote ? "”" : ""}
        </span>
        {f.summary && f.summary !== f.text && <span className="mt-0.5 block text-xs text-muted">{f.summary}</span>}
        <span className={`mt-0.5 block text-[11px] ${tone === "check" ? "text-check" : "text-muted"}`}>{sourceText(f, caption)}</span>
      </span>
    </>
  );
  return (
    <li>
      {f.start != null ? (
        // la o detecție vizuală rămânem pe cadru; o vorbă trebuie auzită, deci pornește
        <button onClick={() => onSeek(f.start!, f.source !== "VISUAL")} className="group -mx-2 flex w-[calc(100%+1rem)] gap-2.5 rounded-md px-2 py-2 text-left hover:bg-wash">
          {body}
        </button>
      ) : (
        <div className="flex gap-2.5 py-2">{body}</div>
      )}
    </li>
  );
}

function Frames({ flags, onSeek }: { flags: Flag[]; onSeek: Seek }) {
  return (
    <div>
      <h3 className="text-sm font-semibold">Cadre marcate</h3>
      {/* pe telefon, o fâșie care se derulează lateral; pe ecran mare, o grilă */}
      <ul className="mt-1.5 flex gap-2 overflow-x-auto pb-1 max-md:-mx-4 max-md:px-4 md:grid md:grid-cols-4 md:gap-x-2 md:gap-y-2 md:overflow-visible lg:grid-cols-5">
        {flags.map((f) => (
          <li key={f.id} className="w-24 shrink-0 md:w-auto">
            <Frame flag={f} onSeek={onSeek} />
          </li>
        ))}
      </ul>
      {flags.some((f) => f.boxApproximate) && <p className="mt-2 text-xs text-muted">Conturul întrerupt arată doar zona aproximativă.</p>}
    </div>
  );
}

function Frame({ flag: f, onSeek }: { flag: Flag; onSeek: Seek }) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const src = mediaUrl(f.frameUrl);
  const solid = flagTone(f) === "solid";
  return (
    <button onClick={() => f.start != null && onSeek(f.start)} className="group block w-full text-left">
      <span className={`relative block overflow-hidden rounded-lg bg-wash ${loaded ? "" : "aspect-[9/16]"}`}>
        {src && !failed ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={`${categoryLabel(f.category)}: ${f.text}`} loading="lazy" onLoad={() => setLoaded(true)} onError={() => setFailed(true)} className="block h-auto w-full" />
            {loaded && <BoxOverlay flag={f} label={false} />}
          </>
        ) : (
          <span className="absolute inset-0 flex items-center justify-center p-2 text-center text-xs text-muted">Cadrul nu e disponibil</span>
        )}
      </span>
      <span className="mt-1 flex items-baseline justify-between gap-1 text-[11px] leading-tight">
        <span className={`min-w-0 break-words ${solid ? "font-medium text-ink" : "text-muted"}`}>{solid ? categoryLabel(f.category) : f.text}</span>
        <span className="shrink-0 text-cobalt tabular-nums group-hover:underline">{interval(f)}</span>
      </span>
      <span className="block truncate text-[11px] text-muted">{solid ? f.text : categoryLabel(f.category)}</span>
    </button>
  );
}
