"use client";

// Clipurile unui influencer, 30 pe pagină, cele mai controversate întâi. Steagul din colț spune treapta semnalului, nu un scor.

import { useEffect, useRef, useState } from "react";
import { useClient, useQuery } from "urql";
import { ArrowIcon } from "@/components/icons";
import { ErrorBox } from "@/components/ui";
import { FlagMark } from "@/components/video/icons";
import { metric } from "@/components/video/lib";
import { CreatorVideosDocument, type CreatorVideosQuery, type VideoOrder } from "@/gql/graphql";
import { categoryLabel, flagTone, fmtTime } from "@/lib/flags";
import { fmtCount, fmtDate } from "@/lib/format";
import { mediaUrl } from "@/lib/media";

type Video = NonNullable<CreatorVideosQuery["influencer"]>["videos"][number];

const PAGE = 30;
const ORDERS: { key: VideoOrder; label: string }[] = [
  { key: "CONTROVERSY", label: "Cu semnale întâi" },
  { key: "RECENT", label: "Cele mai noi" },
];
const GRID = "grid grid-cols-3 gap-x-2 gap-y-3 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-6";

export function VideoGrid({ influencerId }: { influencerId: string }) {
  const [order, setOrder] = useState<VideoOrder>("CONTROVERSY");
  const [page, setPage] = useState(0);
  const top = useRef<HTMLElement>(null);
  const client = useClient();
  const [{ data, fetching, error }, refetch] = useQuery({ query: CreatorVideosDocument, variables: { id: influencerId, offset: page * PAGE, order } });

  // pagina veche rămâne pe ecran, stinsă, până vine cea nouă: grila nu sare
  const [shown, setShown] = useState<CreatorVideosQuery["influencer"]>(null);
  useEffect(() => {
    if (data?.influencer) setShown(data.influencer);
  }, [data]);
  const inf = shown?.id === influencerId ? shown : null;
  const total = inf?.videoCount ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));

  // pagina următoare se cere din timp; pozele ei, abia când se vede
  useEffect(() => {
    if (fetching || page + 1 >= pages) return;
    void client.query(CreatorVideosDocument, { id: influencerId, offset: (page + 1) * PAGE, order }, { requestPolicy: "cache-first" }).toPromise();
  }, [client, fetching, influencerId, order, page, pages]);

  const go = (n: number) => {
    setPage(n);
    const el = top.current;
    // de la butoanele de jos, pagina nouă se citește de la primul rând
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const pager = <Pager page={page} pages={pages} total={total} onPage={go} />;

  return (
    <section ref={top} aria-label="Clipuri" className="min-w-0 scroll-mt-20">
      <header className="mb-4 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div>
            <h2 className="text-lg font-semibold">Clipuri</h2>
            {inf && (
              <p className="text-sm text-muted tabular-nums">
                {inf.reviewedClips} din {total} {total === 1 ? "clip citit" : "clipuri citite"} integral
                {inf.reviewedClips < total && ". Un clip necitit și fără steag poate avea semnale"}
              </p>
            )}
          </div>
          <div role="group" aria-label="Ordinea clipurilor" className="flex rounded-full bg-wash p-1 max-md:w-full">
            {ORDERS.map((o) => (
              <button
                key={o.key}
                aria-pressed={order === o.key}
                onClick={() => {
                  setOrder(o.key);
                  setPage(0);
                }}
                className={`min-h-11 rounded-full px-3.5 text-sm font-medium max-md:flex-1 md:min-h-8 ${order === o.key ? "bg-white text-ink" : "text-muted hover:text-ink"}`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs text-muted">
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            <li className="flex items-center gap-1.5">
              <FlagMark tone="solid" size={18} /> confirmat sau citat exact
            </li>
            <li className="flex items-center gap-1.5">
              <FlagMark tone="check" size={18} /> de verificat
            </li>
          </ul>
          {total > PAGE && <div className="max-md:hidden">{pager}</div>}
        </div>
      </header>

      {error && !inf ? (
        <div className="space-y-2">
          <ErrorBox error={error} />
          <button onClick={() => refetch({ requestPolicy: "network-only" })} className="min-h-11 text-sm font-medium text-cobalt">
            Încearcă din nou
          </button>
        </div>
      ) : !inf ? (
        <div className={GRID} role="status" aria-label="Se încarcă clipurile">
          {Array.from({ length: PAGE }, (_, i) => (
            <div key={i}>
              <div className="aspect-[3/4] rounded-lg bg-wash" />
              <div className="h-9 md:h-5" />
            </div>
          ))}
        </div>
      ) : (
        <ul className={`${GRID} transition-opacity ${fetching && data?.influencer !== shown ? "opacity-50" : ""}`} aria-busy={fetching}>
          {inf.videos.map((v) => (
            <Tile key={v.id} v={v} />
          ))}
        </ul>
      )}
      {inf && !inf.videos.length && <p className="text-sm text-muted">Niciun clip descărcat încă.</p>}
      {total > PAGE && <div className="mt-5 border-t border-line pt-3">{pager}</div>}
    </section>
  );
}

function Pager({ page, pages, total, onPage }: { page: number; pages: number; total: number; onPage: (n: number) => void }) {
  const btn = "flex h-11 w-11 items-center justify-center rounded-full text-ink hover:bg-wash disabled:text-[#c3c7d0] disabled:hover:bg-transparent md:h-9 md:w-9";
  return (
    <nav aria-label="Paginile cu clipuri" className="flex items-center justify-between gap-1 md:justify-end">
      <button className={btn} disabled={page === 0} onClick={() => onPage(page - 1)} aria-label="Clipurile anterioare">
        <ArrowIcon className="rotate-180" />
      </button>
      <span className="text-sm whitespace-nowrap text-ink tabular-nums" aria-live="polite">
        {page * PAGE + 1}–{Math.min(total, (page + 1) * PAGE)} din {total}
      </span>
      <button className={btn} disabled={page + 1 >= pages} onClick={() => onPage(page + 1)} aria-label="Clipurile următoare">
        <ArrowIcon />
      </button>
    </nav>
  );
}

function Tile({ v }: { v: Video }) {
  const [failed, setFailed] = useState(false);
  const src = mediaUrl(v.coverUrl);
  const solid = [...new Set(v.flags.filter((f) => flagTone(f) === "solid").map((f) => f.category))];
  // o categorie deja confirmată nu se mai repetă ca neverificată
  const check = [...new Set(v.flags.filter((f) => flagTone(f) === "check").map((f) => f.category))].filter((c) => !solid.includes(c));
  const tone = solid.length ? "solid" : check.length ? "check" : null;
  const views = fmtCount(metric(v, "views"));
  const length = v.videoUrl ? fmtTime(v.durationSeconds) : "foto";
  const names = [...solid, ...check].map(categoryLabel);
  const label = [
    `Clip din ${fmtDate(v.postedAt)}, ${views} vizualizări${length ? `, ${length}` : ""}`,
    solid.length ? `Confirmat sau citat: ${solid.map(categoryLabel).join(", ")}` : "",
    check.length ? `De verificat: ${check.map(categoryLabel).join(", ")}` : "",
    "Se deschide într-o filă nouă",
  ]
    .filter(Boolean)
    .join(". ");

  return (
    <li className="min-w-0">
      <a href={`/video/${v.id}`} target="_blank" rel="noopener" aria-label={label} className="group block">
        <span className="relative block aspect-[3/4] overflow-hidden rounded-lg bg-wash">
          {src && !failed ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover" />
          ) : (
            <span className="flex h-full items-center p-2 text-xs leading-snug text-muted">
              <span className="line-clamp-5">{v.caption || "Fără copertă"}</span>
            </span>
          )}
          {tone && <FlagMark tone={tone} className="absolute top-1.5 right-1.5" />}
          {/* pe ecran mare, categoriile apar la hover și la focus; pe telefon stau scrise sub copertă */}
          <span className="absolute inset-x-0 bottom-0 hidden bg-white/95 p-2 text-xs leading-snug text-ink opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 md:block">
            {solid.length > 0 && <span className="block font-medium">{solid.map(categoryLabel).join(", ")}</span>}
            {check.length > 0 && <span className="block text-check">De verificat: {check.map(categoryLabel).join(", ")}</span>}
            {(v.about || v.caption) && <span className="mt-0.5 line-clamp-3 text-muted">{v.about || v.caption}</span>}
            <span className="block text-muted">{fmtDate(v.postedAt)}</span>
          </span>
        </span>
        <span className="mt-1 flex justify-between gap-1 text-xs text-muted tabular-nums">
          <span title={`${views} vizualizări`}>{views}</span>
          <span>{length}</span>
        </span>
        {names.length > 0 && (
          <span className={`block truncate text-xs md:hidden ${solid.length ? "text-ink" : "text-check"}`}>
            {names[0]}
            {names.length > 1 && ` +${names.length - 1}`}
          </span>
        )}
      </a>
    </li>
  );
}
