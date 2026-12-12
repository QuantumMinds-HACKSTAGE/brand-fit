"use client";

// Clipurile unei categorii de semnal, deschise din coloana laterală: întâi cele confirmate sau citate, apoi cele de
// verificat, fiecare cu marcajul lui. Se deschid în tab nou, ca pagina creatorului să rămână unde era.

import { useState } from "react";
import { useQuery } from "urql";
import { CreatorSignalClipsDocument } from "@/gql/graphql";
import { Spinner } from "@/components/ui";
import { TONE_HEX, flagTone } from "@/lib/flags";
import { fmtCount, fmtDate } from "@/lib/format";
import { mediaUrl } from "@/lib/media";

const FIRST = 6;

export function SignalClips({ influencerId, category }: { influencerId: string; category: string }) {
  const [{ data, fetching, error }] = useQuery({ query: CreatorSignalClipsDocument, variables: { id: influencerId } });
  const [all, setAll] = useState(false);
  if (fetching && !data)
    return (
      <p className="flex items-center gap-2 py-2 text-xs text-muted">
        <Spinner /> Se încarcă clipurile…
      </p>
    );
  if (error) return <p className="py-2 text-xs text-flag">Clipurile nu s-au putut încărca.</p>;

  const clips = (data?.influencer?.videos ?? [])
    .map((v) => {
      const own = v.flags.filter((f) => f.category === category && f.weight > 0);
      return { v, solid: own.some((f) => flagTone(f) === "solid"), any: own.length > 0 };
    })
    .filter((x) => x.any)
    .sort((a, b) => Number(b.solid) - Number(a.solid) || b.v.postedAt.localeCompare(a.v.postedAt));
  if (!clips.length) return <p className="py-2 text-xs text-muted">Niciun clip în lista curentă.</p>;
  const shown = all ? clips : clips.slice(0, FIRST);

  return (
    <div className="pb-2">
      <ul className="space-y-1">
        {shown.map(({ v, solid }) => {
          const cover = mediaUrl(v.coverUrl);
          const views = Number((v.metrics as { views?: number } | null)?.views ?? 0);
          return (
            <li key={v.id}>
              <a href={`/video/${v.id}`} target="_blank" rel="noreferrer" className="group -mx-1.5 flex items-center gap-2.5 rounded-md p-1.5 hover:bg-wash">
                <span className="relative h-14 w-8 shrink-0 overflow-hidden rounded bg-wash">
                  {cover && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={cover} alt="" loading="lazy" className="h-full w-full object-cover" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-xs leading-snug text-ink group-hover:underline">{v.about ?? v.caption ?? "Clip fără descriere"}</span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: solid ? TONE_HEX.solid : TONE_HEX.check }} aria-hidden />
                    <span className={solid ? "text-ink" : "text-check"}>{solid ? "confirmat" : "de verificat"}</span>
                    <span>· {fmtDate(v.postedAt)}</span>
                    {views > 0 && <span>· {fmtCount(views)} viz.</span>}
                  </span>
                </span>
              </a>
            </li>
          );
        })}
      </ul>
      {clips.length > FIRST && (
        <button onClick={() => setAll(!all)} className="mt-1 min-h-9 text-xs font-medium text-cobalt hover:underline">
          {all ? "Arată mai puține" : `Arată toate cele ${clips.length}`}
        </button>
      )}
    </div>
  );
}
