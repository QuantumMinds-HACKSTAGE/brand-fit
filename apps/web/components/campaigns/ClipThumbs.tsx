"use client";

// Clipurile-dovadă ca șir de coperți; fiecare duce la pagina clipului.

import Link from "next/link";
import { useState } from "react";
import { PlayIcon } from "@/components/icons";
import { mediaUrl } from "@/lib/media";

function Thumb({ id, n }: { id: string; n: number }) {
  const [failed, setFailed] = useState(false);
  const src = failed ? null : mediaUrl(`/media/cover/${encodeURIComponent(id)}`);
  return (
    <Link href={`/video/${id}`} aria-label={`Deschide clipul ${n}`} className="block aspect-[3/4] w-12 overflow-hidden rounded-md bg-wash hover:opacity-85">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover" />
      ) : (
        <span className="flex h-full w-full items-center justify-center text-muted">
          <PlayIcon width={16} height={16} />
        </span>
      )}
    </Link>
  );
}

export function ClipThumbs({ ids, max = 5 }: { ids: string[]; max?: number }) {
  const [all, setAll] = useState(false);
  // același clip poate fi dovadă de mai multe ori
  const unique = [...new Set(ids)];
  if (!unique.length) return null;
  const shown = all ? unique : unique.slice(0, max);
  return (
    <div className="flex flex-wrap gap-1.5">
      {shown.map((id, i) => (
        <Thumb key={id} id={id} n={i + 1} />
      ))}
      {unique.length > shown.length && (
        <button onClick={() => setAll(true)} aria-label={`Arată toate cele ${unique.length} clipuri`} className="flex aspect-[3/4] w-12 items-center justify-center rounded-md bg-wash text-sm font-medium text-ink hover:bg-line">
          +{unique.length - shown.length}
        </button>
      )}
    </div>
  );
}
