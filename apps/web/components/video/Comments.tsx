// Comentariile publicului, cele mai apreciate întâi. Fără nume: sunt oameni obișnuiți, nu creatorul analizat.

import { fmtCount } from "@/lib/format";
import type { Clip } from "./lib";

export function Comments({ clip }: { clip: Clip }) {
  const list = clip.comments;
  if (!list.length) return <p className="text-sm text-muted">Nu avem comentarii salvate pentru acest clip.</p>;
  return (
    <div>
      <h2 className="sr-only">Comentarii</h2>
      <p className="text-xs text-muted">
        {list.length} comentarii de top, cele mai apreciate întâi. Sunt reacțiile publicului, nu afirmații ale creatorului.
      </p>
      <ul className="mt-1 divide-y divide-line">
        {list.map((c, i) => (
          <li key={i} className="flex gap-3 py-2">
            <p className="min-w-0 flex-1 text-[13px] leading-snug break-words whitespace-pre-line text-ink">{c.text}</p>
            {c.likes != null && (
              <span className="shrink-0 text-xs text-muted tabular-nums" title={`${c.likes} aprecieri`}>
                {fmtCount(c.likes)} aprecieri
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
