"use client";

// Pagina unui clip: clipul cu linia timpului în stânga, iar semnalele, transcrierea și detaliile în file, una deschisă odată.
// Pe telefon clipul stă fixat sus și filele sub el.

import Link from "next/link";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { ExternalIcon, PlayIcon } from "@/components/icons";
import { Avatar } from "@/components/visual";
import { flagTone, fmtTime } from "@/lib/flags";
import { fmtDate } from "@/lib/format";
import { mediaUrl } from "@/lib/media";
import { About, Metrics } from "./About";
import { Comments } from "./Comments";
import { Findings } from "./Findings";
import { ExpandIcon, FlagMark, MutedIcon, NextFlagIcon, PauseIcon, ShrinkIcon, SoundIcon } from "./icons";
import { endOf, flagName, interval, type Clip, type Flag } from "./lib";
import { Lyrics } from "./Lyrics";
import { Stage } from "./Stage";
import { Timeline } from "./Timeline";
import { usePlayer } from "./usePlayer";

type Tab = "signals" | "lyrics" | "comments" | "about";

export function VideoView({ clip }: { clip: Clip }) {
  const p = usePlayer(mediaUrl(clip.videoUrl), clip.durationSeconds);
  const [coverRatio, setCoverRatio] = useState(9 / 16);
  const ratio = p.size ? p.size.w / p.size.h : coverRatio;
  const real = clip.flags.filter((f) => flagTone(f) !== "info");
  const hasText = clip.transcript.length > 0;
  const [tab, setTab] = useState<Tab>(clip.flags.length || !hasText ? "signals" : "lyrics");
  const [big, setBig] = useState(false);
  // un clip lat nu încape lângă butoane
  const stacked = big || ratio > 0.9;

  const { seek } = p;
  const onSeek = useCallback((t: number, play?: boolean) => seek(t, play), [seek]);

  const stops = [...new Set(real.flatMap((f) => (f.start == null ? [] : [f.start])))].sort((a, b) => a - b);
  const next = stops.find((s) => s > p.time + 0.5) ?? stops[0];

  const now = p.started ? (real.find((f) => f.start != null && p.time >= f.start - 0.3 && p.time <= endOf(f) + 0.3) ?? null) : null;
  const creator = clip.influencer;

  useEffect(() => {
    document.title = `Clip @${creator.handle}, ${fmtDate(clip.postedAt)} | Brand-Fit`;
  }, [creator.handle, clip.postedAt]);

  const rows = new Set(clip.flags.filter((f) => f.start != null).map((f) => f.category)).size;
  const tabs: { key: Tab; label: string }[] = [
    { key: "signals", label: real.length ? `Semnale (${real.length})` : "Semnale" },
    { key: "lyrics", label: "Transcriere" },
    { key: "comments", label: clip.comments.length ? `Comentarii (${clip.comments.length})` : "Comentarii" },
    { key: "about", label: "Detalii" },
  ];

  return (
    // compact: clipul în stânga, o singură coloană cu file în dreapta; pe telefon clipul sus și filele dedesubt
    <div className="mx-auto max-w-6xl px-4 max-md:flex max-md:h-[calc(100dvh-121px-env(safe-area-inset-bottom))] max-md:flex-col md:grid md:grid-cols-[auto_minmax(0,1fr)] md:items-start md:gap-6 md:px-6 md:py-5">
      <div
        style={{ "--r": ratio, "--rows": rows } as CSSProperties}
        className={`shrink-0 max-md:pt-3 md:sticky md:top-20 md:w-[clamp(300px,calc(var(--h)*var(--r)),440px)] md:[--h:min(calc(100dvh-210px-var(--rows)*20px),520px)] ${big ? "max-md:[--h:52dvh]" : "max-md:[--h:clamp(170px,27dvh,240px)]"}`}
      >
        <div className={`flex ${stacked ? "max-md:flex-col max-md:gap-2" : "max-md:gap-3"} md:flex-col md:gap-2`}>
          <div className={`flex justify-center md:w-full ${stacked ? "w-full" : "max-md:w-[calc(var(--h)*var(--r))] max-md:shrink-0"}`}>
            <Stage clip={clip} player={p} ratio={ratio} onRatio={setCoverRatio} />
          </div>
          <div className={`min-w-0 md:w-full ${stacked ? "" : "max-md:flex max-md:flex-1 max-md:flex-col"}`}>
            {!stacked && (
              <div className="min-h-0 flex-1 overflow-hidden md:hidden">
                <Link href={`/influencer/${creator.id}`} className="flex min-h-11 items-center gap-2">
                  <Avatar handle={creator.handle} name={creator.displayName} size={28} />
                  <span className="min-w-0 truncate text-sm font-semibold">@{creator.handle}</span>
                </Link>
                <NowPlaying now={now} clip={clip} />
              </div>
            )}
            <div className="flex items-center gap-1.5 md:gap-2 md:pt-1">
              <button onClick={p.toggle} disabled={p.mode === "photo" || p.mode === "failed"} aria-label={p.playing ? "Pauză" : "Redă"} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ink text-white hover:bg-ink/85 disabled:bg-line md:h-10 md:w-10">
                {p.playing ? <PauseIcon /> : <PlayIcon />}
              </button>
              <button onClick={p.toggleMuted} aria-label={p.muted ? "Pornește sunetul" : "Oprește sunetul"} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-wash md:h-10 md:w-10">
                {p.muted ? <MutedIcon /> : <SoundIcon />}
              </button>
              {next != null && (
                <button onClick={() => p.seek(next, p.playing)} aria-label="Următorul semnal" className="flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full text-xs font-medium whitespace-nowrap hover:bg-wash md:h-10 md:bg-wash md:px-3 md:hover:bg-line">
                  <NextFlagIcon />
                  <span className="max-md:hidden">Semnalul următor</span>
                </button>
              )}
              {p.duration > 0 && (
                <span className="ml-auto pl-2 text-xs whitespace-nowrap text-muted tabular-nums max-md:hidden">
                  <span className="font-medium text-ink">{fmtTime(Math.floor(p.time))}</span> / {fmtTime(Math.floor(p.duration))}
                </span>
              )}
              <button onClick={() => setBig(!big)} aria-label={big ? "Micșorează clipul" : "Mărește clipul"} className="ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-wash md:hidden">
                {big ? <ShrinkIcon /> : <ExpandIcon />}
              </button>
            </div>
          </div>
        </div>
        <div className="mt-1 max-md:hidden">
          <Timeline flags={clip.flags} player={p} variant="rows" />
        </div>
        <div className="flex items-center gap-3 md:hidden">
          <Timeline flags={clip.flags} player={p} variant="single" />
          {p.duration > 0 && (
            <span className="shrink-0 text-xs text-muted tabular-nums">
              <span className="font-medium text-ink">{fmtTime(Math.floor(p.time))}</span> / {fmtTime(Math.floor(p.duration))}
            </span>
          )}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col md:sticky md:top-20 md:h-[calc(100dvh-7rem)] md:max-h-[760px]">
        <header className="flex shrink-0 items-center gap-3 pb-3 max-md:hidden">
          <Link href={`/influencer/${creator.id}`} className="shrink-0 rounded-full" aria-label={`Pagina lui ${creator.displayName || creator.handle}`}>
            <Avatar handle={creator.handle} name={creator.displayName} size={36} />
          </Link>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted">
              <Link href={`/influencer/${creator.id}`} className="font-medium text-ink hover:underline">
                {creator.displayName || creator.handle}
              </Link>
              <span>
                @{creator.handle}, {fmtDate(clip.postedAt)}
              </span>
              <a href={clip.url} target="_blank" rel="noreferrer" className="ml-auto flex items-center gap-1 font-medium text-cobalt hover:underline">
                TikTok <ExternalIcon width={12} height={12} />
              </a>
            </p>
            <h1 className="line-clamp-2 text-sm leading-snug font-semibold">{clip.about ?? `Clip de ${clip.durationSeconds ? fmtTime(clip.durationSeconds) : "pe TikTok"}`}</h1>
            <Metrics clip={clip} className="mt-0.5" />
          </div>
        </header>

        <div role="tablist" aria-label="Secțiunile clipului" className="grid shrink-0 grid-cols-4 border-b border-line max-md:-mx-4">
          {tabs.map((t) => (
            <button key={t.key} role="tab" aria-selected={tab === t.key} aria-controls={`panel-${t.key}`} onClick={() => setTab(t.key)} className={`min-h-11 truncate border-b-2 px-1 text-xs font-medium sm:text-sm md:min-h-9 md:text-xs ${tab === t.key ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink"}`}>
              {t.label}
            </button>
          ))}
        </div>

        <section id="panel-signals" role="tabpanel" aria-label="Semnale" className={`${tab === "signals" ? "" : "hidden"} min-h-0 flex-1 overflow-y-auto overscroll-contain pt-2 pb-6`}>
          <Findings clip={clip} onSeek={onSeek} />
        </section>
        <section id="panel-lyrics" role="tabpanel" aria-label="Transcriere" className={`${tab === "lyrics" ? "flex" : "hidden"} min-h-0 flex-1 flex-col pt-2`}>
          <Lyrics clip={clip} time={p.time} live={p.started} visible={tab === "lyrics"} onSeek={onSeek} />
        </section>
        <section id="panel-comments" role="tabpanel" aria-label="Comentarii" className={`${tab === "comments" ? "" : "hidden"} min-h-0 flex-1 overflow-y-auto overscroll-contain pt-2 pb-6`}>
          <Comments clip={clip} />
        </section>
        <section id="panel-about" role="tabpanel" aria-label="Detalii" className={`${tab === "about" ? "" : "hidden"} min-h-0 flex-1 overflow-y-auto overscroll-contain pt-3 pb-6`}>
          <About clip={clip} />
        </section>
      </div>
    </div>
  );
}

/** Pe telefon, lângă clip: ce semnal se vede sau se aude chiar acum. */
function NowPlaying({ now, clip }: { now: Flag | null; clip: Clip }) {
  if (!now) return <p className="line-clamp-4 text-sm leading-snug text-muted">{clip.about ?? `Postat pe ${fmtDate(clip.postedAt)}`}</p>;
  return (
    <div className="flex gap-2">
      <FlagMark tone={flagTone(now)} size={20} />
      <p className="min-w-0 text-sm leading-snug">
        <span className="font-semibold">{flagName(now)}</span>
        <span className="block text-xs text-muted tabular-nums">{interval(now)}</span>
        <span className="line-clamp-2 text-xs text-muted">{now.text}</span>
      </p>
    </div>
  );
}
