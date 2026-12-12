"use client";

// Poza de profil ca imagine pătrată, mare (Avatar e cercul mic). Fără poză: inițialele pe un fond liniștit.

import { useState } from "react";
import { avatarUrl } from "@/lib/media";

function initials(handle: string, name?: string | null) {
  const parts = (name || handle)
    .replace(/[^\p{L}\p{N} ._-]/gu, "")
    .split(/[ ._-]+/)
    .filter(Boolean);
  return ((parts[0]?.[0] ?? handle[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

export function CreatorPhoto({
  handle,
  name,
  hasPhoto = true,
  eager,
  dim,
  className = "",
}: {
  handle: string;
  name?: string | null;
  /** false pentru conturile neurmărite: nu au poză la noi, deci nici nu o cerem */
  hasPhoto?: boolean;
  eager?: boolean;
  dim?: boolean;
  className?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const src = hasPhoto && failed !== handle ? avatarUrl(handle) : null;
  return (
    <span className={`relative block aspect-square shrink-0 overflow-hidden bg-wash [container-type:inline-size] ${className}`}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          width={720}
          height={720}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          onError={() => setFailed(handle)}
          className={`h-full w-full object-cover ${dim ? "opacity-45 grayscale" : ""}`}
        />
      ) : (
        <span className="flex h-full w-full items-center justify-center text-[28cqw] font-medium text-muted/60" aria-hidden>
          {initials(handle, name)}
        </span>
      )}
      {/* muchie abia vizibilă: unele poze au fundal alb și s-ar topi în pagină */}
      <span className="pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-ink/8 ring-inset" aria-hidden />
    </span>
  );
}
