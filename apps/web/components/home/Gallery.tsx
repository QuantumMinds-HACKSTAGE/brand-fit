"use client";

// Galeria de pe prima pagină: poza mare, numele, urmăritorii și un rând cu ce s-a găsit în clipuri.

import Link from "next/link";
import { accountStatus, fmtAgo, fmtCount } from "@/lib/format";
import { CreatorPhoto } from "./CreatorPhoto";
import { clips, count, findSignal, joinCounts, joinLabels, signalsOf, type Row } from "./signals";

const GRID = "grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 md:grid-cols-4 md:gap-x-5 md:gap-y-8 lg:grid-cols-5 xl:grid-cols-6";

export function Gallery({ rows, flag, eager = 12 }: { rows: Row[]; flag?: string; eager?: number }) {
  return (
    <ul className={GRID}>
      {rows.map((r, i) => (
        <li key={r.id} className="min-w-0">
          <Tile r={r} flag={flag} eager={i < eager} />
        </li>
      ))}
    </ul>
  );
}

function Tile({ r, flag, eager }: { r: Row; flag?: string; eager: boolean }) {
  const st = accountStatus(r);
  const severe = r.alerts.some((a) => a.severity === "MARE");
  return (
    <Link href={`/influencer/${r.id}`} className="group block">
      <span className="relative block">
        <CreatorPhoto handle={r.handle} name={r.displayName} hasPhoto={st.key !== "external"} eager={eager} className="rounded-lg" />
        {r.alerts.length > 0 && (
          <span className={`absolute top-2 left-2 rounded-md bg-white px-2 py-1 text-xs font-semibold ${severe ? "text-flag" : "text-check"}`}>{count(r.alerts.length, "alertă nouă", "alerte noi")}</span>
        )}
      </span>
      <span className="mt-2.5 block truncate text-sm font-semibold text-ink group-hover:underline md:text-base">{r.displayName || r.handle}</span>
      <span className="flex items-baseline justify-between gap-2 text-xs text-muted">
        <span className="truncate">
          @{r.handle}
          {r.inRoster && ", în roster"}
        </span>
        {!!r.followers && (
          <span className="shrink-0 font-medium tabular-nums text-ink" title="urmăritori">
            {fmtCount(r.followers)}
            <span className="sr-only"> urmăritori</span>
          </span>
        )}
      </span>
      <span className="mt-1 block text-xs leading-[1.45]">
        <Finding r={r} flag={flag} />
      </span>
    </Link>
  );
}

/** Rândul de sub nume. Cu un semnal ales în filtru, vorbește doar despre el. */
export function Finding({ r, flag }: { r: Row; flag?: string }) {
  const st = accountStatus(r);
  if (st.key === "external") return <span className="text-muted">Apare doar în clipurile altora</span>;
  if (st.key === "queued") return <span className="text-cobalt">În coadă, adăugat {fmtAgo(r.addedAt)}</span>;
  if (st.key === "processing")
    return (
      <span className="text-cobalt">
        În lucru: {r.processedCount} din {clips(r.videoCount)}
      </span>
    );

  const s = signalsOf(r);
  if (!s || !r.processedCount) return <span className="text-muted">Niciun clip citit încă</span>;

  const one = flag ? findSignal(s, flag) : null;
  if (one)
    return (
      <>
        {one.clips > 0 && <span className={one === s.promo ? "text-ink" : "text-flag"}>{clips(one.clips)}</span>}
        {one.clips > 0 && one.toCheck > 0 && <span className="text-muted">, </span>}
        {one.toCheck > 0 && <span className="text-check">{one.clips ? `${one.toCheck} de verificat` : `${clips(one.toCheck)} de verificat`}</span>}
      </>
    );

  if (!s.solid.length && !s.check.length)
    return (
      <span className="text-muted">
        Niciun semnal în {clips(r.processedCount)}
        <Followed n={s.followed.length} />
      </span>
    );
  return (
    <>
      {s.solid.length > 0 && <span className="line-clamp-3 text-flag">{joinCounts(s.solid)}</span>}
      {s.check.length > 0 && <span className="line-clamp-2 text-check">{s.solid.length ? `Încă ${s.check.length} de verificat` : `De verificat: ${joinLabels(s.check, 2).toLowerCase()}`}</span>}
      <span className="text-muted">
        <Followed n={s.followed.length} />
      </span>
    </>
  );
}

const Followed = ({ n }: { n: number }) => (n ? <span className="block">{count(n, "întrebare urmărită, găsită", "întrebări urmărite, găsite")}</span> : null);

/** Aceeași grilă, goală: interogarea durează până la 3 secunde. */
export function GallerySkeleton() {
  return (
    <div role="status" aria-label="Se încarcă influencerii">
      <div className={GRID} aria-hidden>
        {Array.from({ length: 18 }, (_, i) => (
          <div key={i} className="animate-pulse" style={{ animationDelay: `${(i % 6) * 80}ms` }}>
            <div className="aspect-square rounded-lg bg-wash" />
            <div className="mt-3 h-3.5 w-2/3 rounded bg-wash" />
            <div className="mt-2 h-3 w-1/2 rounded bg-wash" />
          </div>
        ))}
      </div>
    </div>
  );
}
