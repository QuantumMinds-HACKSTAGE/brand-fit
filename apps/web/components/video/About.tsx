// Contextul clipului: cifrele, descrierea, sunetul, eticheta de reclamă și brandurile.

import { ExternalIcon } from "@/components/icons";
import { flagTone } from "@/lib/flags";
import { fmtCount, fmtDate } from "@/lib/format";
import { fold, inCaption, metric, pieces, type Clip } from "./lib";
import { MarkedText } from "./MarkedText";

const METRICS = [
  ["views", "vizualizări"],
  ["likes", "aprecieri"],
  ["comments", "comentarii"],
  ["shares", "distribuiri"],
  ["saves", "salvări"],
] as const;

export function Metrics({ clip, className = "" }: { clip: Clip; className?: string }) {
  return (
    <dl className={`flex flex-wrap gap-x-3 gap-y-0.5 text-xs ${className}`}>
      {METRICS.map(([key, label]) => {
        const n = metric(clip, key);
        return n == null ? null : (
          <div key={key} className="flex gap-1.5">
            <dt className="order-last text-muted">{label}</dt>
            <dd className="font-semibold tabular-nums">{fmtCount(n)}</dd>
          </div>
        );
      })}
    </dl>
  );
}

export function About({ clip }: { clip: Clip }) {
  // un citat din descriere se colorează acolo unde apare
  const caption = clip.caption?.trim() ?? "";
  const marks = clip.flags
    .filter((f) => f.source === "QUOTE" && f.start == null && inCaption(f, caption))
    .map((f) => {
      const start = fold(caption).indexOf(fold(f.text.trim()));
      return { start, end: start + f.text.trim().length, strong: true, tone: flagTone(f) };
    });
  return (
    <div className="space-y-4 text-[13px]">
      <div className="space-y-3 md:hidden">
        {clip.about && <p className="text-sm font-medium">{clip.about}</p>}
        <Metrics clip={clip} />
        <p className="text-muted">Postat pe {fmtDate(clip.postedAt)}</p>
        <a href={clip.url} target="_blank" rel="noreferrer" className="flex min-h-11 items-center gap-1.5 font-medium text-cobalt">
          Originalul pe TikTok <ExternalIcon width={16} height={16} />
        </a>
      </div>
      {caption && (
        <div>
          <h2 className="font-semibold">Descrierea clipului</h2>
          <p className="mt-1 break-words whitespace-pre-line text-ink">
            <MarkedText parts={pieces(caption, marks)} />
          </p>
        </div>
      )}
      {(clip.brands.length > 0 || clip.adLabel) && (
        <div>
          <h2 className="font-semibold">Branduri</h2>
          {clip.adLabel && <p className="mt-1 text-muted">Clipul poartă eticheta de reclamă TikTok.</p>}
          <ul className="mt-1 divide-y divide-line">
            {[...clip.brands]
              .sort((a, b) => +b.promoted - +a.promoted)
              .map((b) => (
                <li key={b.name} className="py-2">
                  <p className="flex items-baseline justify-between gap-3">
                    <span className="font-medium">{b.name}</span>
                    <span className="shrink-0 text-xs text-muted">{b.promoted ? (b.markedAd ? "promovat, marcat ca reclamă" : "promovat") : "doar menționat"}</span>
                  </p>
                  {b.quote && <p className="mt-0.5 break-words text-muted">„{b.quote}”</p>}
                </li>
              ))}
          </ul>
        </div>
      )}
      {clip.soundTitle && (
        <div>
          <h2 className="font-semibold">Sunet</h2>
          <p className="mt-1 text-muted">{clip.soundTitle === "original sound" ? "Sunet original" : clip.soundTitle}</p>
        </div>
      )}
    </div>
  );
}
