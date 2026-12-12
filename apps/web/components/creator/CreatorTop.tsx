"use client";

// Prima secțiune a paginii: cine e creatorul, cifrele lui și graficele cu clipurile din perioada urmărită.

import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "urql";
import { CreatorTopDocument } from "@/gql/graphql";
import { useRefetchOnActivity } from "@/components/activity/ActivityContext";
import { ErrorBox } from "@/components/ui";
import { fmtCount, fmtDate } from "@/lib/format";
import { useClips, usePeers, type Clip } from "./top/data";
import { Figures } from "./top/Figures";
import { Identity } from "./top/Identity";
import { RhythmChart } from "./top/RhythmChart";
import { count, fmtDay, logScale, timeDomain } from "./top/scale";
import { Cover, ViewsChart } from "./top/ViewsChart";

export function CreatorTop({ id, actions }: { id: string; actions?: ReactNode }) {
  const [{ data, error }, refetch] = useQuery({ query: CreatorTopDocument, variables: { id } });
  useRefetchOnActivity(refetch);
  const inf = data?.influencer?.id === id ? data.influencer : null;
  const { clips, ready } = useClips(inf);
  const peers = usePeers(!!inf?.isAnalyzed);

  if (!inf) return error ? <ErrorBox error={error} /> : <Skeleton />;
  return (
    <section className="space-y-6 md:space-y-7">
      <Identity inf={inf} actions={actions} />
      {inf.isAnalyzed ? (
        <>
          <Figures inf={inf} peers={peers} clips={clips} signalsReady={ready} />
          <Charts clips={clips} />
        </>
      ) : (
        inf.followers != null && inf.followers > 0 && (
          <p className="text-sm text-muted">
            <b className="text-2xl font-semibold text-ink">{fmtCount(inf.followers)}</b> urmăritori
          </p>
        )
      )}
    </section>
  );
}

function Charts({ clips }: { clips: Clip[] }) {
  const [tab, setTab] = useState<"views" | "rhythm">("views");
  const domain = useMemo(() => (clips.length ? timeDomain(clips[0].t) : null), [clips]);
  if (!domain) return <p className="border-t border-line pt-5 text-sm text-muted">Nu avem niciun clip de la acest cont, deci nu e nimic de desenat.</p>;
  if (clips.length === 1) return <OnlyClip clip={clips[0]} />;

  const views = clips.map((c) => c.views);
  const { ticks } = logScale(Math.min(...views), Math.max(...views));
  const step = ticks[1] / ticks[0] > 5 ? "10" : "vreo 3";
  const tabs = [
    ["views", "Vizualizări"],
    ["rhythm", "Ritm de postare"],
  ] as const;
  return (
    <div>
      {/* pe telefon câte un grafic odată, pe toată lățimea */}
      <div role="tablist" aria-label="Grafice" className="mb-4 grid grid-cols-2 border-b border-line md:hidden">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`-mb-px min-h-11 border-b-2 text-sm font-medium ${tab === key ? "border-cobalt text-ink" : "border-transparent text-muted"}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(260px,30%)]">
        <div className={`min-w-0 ${tab === "views" ? "" : "max-md:hidden"}`}>
          <Title title="Vizualizări pe clip">
            {count(clips.length, "clip", "clipuri")} din {fmtDay(clips[0].t)} până azi. Fiecare linie înseamnă de {step} ori mai mult decât cea de sub ea.
          </Title>
          <ViewsChart clips={clips} domain={domain} />
        </div>
        <div className={`min-w-0 ${tab === "rhythm" ? "" : "max-md:hidden"}`}>
          <Title title="Ritm de postare">Clipuri pe săptămână, numărate înapoi de azi.{domain.partial && " Prima e incompletă."}</Title>
          <RhythmChart clips={clips} domain={domain} />
        </div>
      </div>
    </div>
  );
}

function Title({ title, children }: { title: string; children: ReactNode }) {
  return (
    <header className="mb-2 md:mb-3">
      <h2 className="text-lg font-semibold max-md:sr-only">{title}</h2>
      <p className="text-xs text-muted md:text-sm">{children}</p>
    </header>
  );
}

/** Un singur punct nu e un grafic: arătăm clipul. */
function OnlyClip({ clip }: { clip: Clip }) {
  return (
    <a href={`/video/${clip.id}`} target="_blank" rel="noreferrer" className="flex items-center gap-4 border-t border-line pt-5">
      <Cover url={clip.coverUrl} className="h-40 w-[90px]" />
      <span className="min-w-0 text-sm text-muted">
        <span className="block text-ink">
          <b className="text-2xl font-semibold">{fmtCount(clip.views)}</b> vizualizări
        </span>
        Singurul clip pe care îl avem de la acest cont, din {fmtDate(new Date(clip.t).toISOString())}. Prea puțin pentru un grafic sau pentru o concluzie.
        {clip.caption && <span className="mt-1 line-clamp-2 text-ink">{clip.caption}</span>}
        <span className="mt-1 block text-cobalt">Deschide clipul</span>
      </span>
    </a>
  );
}

/** Aceleași înălțimi ca la conținut, ca pagina să nu sară. */
function Skeleton() {
  return (
    <section aria-busy="true" aria-label="Se încarcă" className="space-y-7">
      <div className="flex items-center gap-4 md:gap-7">
        <span className="size-[88px] shrink-0 rounded-full bg-wash md:size-36" />
        <span className="w-full space-y-3">
          <span className="block h-8 w-52 max-w-full rounded bg-wash" />
          <span className="block h-4 w-36 rounded bg-wash" />
        </span>
      </div>
      <div className="h-[360px] rounded-lg bg-wash/60 md:h-[140px]" />
      <div className="h-[380px] rounded-lg bg-wash/60 md:h-[340px]" />
    </section>
  );
}
