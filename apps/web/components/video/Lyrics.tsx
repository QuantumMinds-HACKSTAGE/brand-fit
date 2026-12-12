"use client";

// Transcrierea ca o pagină de versuri: rândul curent în negru, restul stins, iar containerul îl urmărește singur.
// Când omul derulează el, urmărirea se oprește până apasă „Înapoi la rândul curent”.

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { flagTone, fmtTime } from "@/lib/flags";
import { pieces, type Clip, type Piece } from "./lib";
import { MarkedText } from "./MarkedText";

export function Lyrics({ clip, time, live, visible, onSeek }: { clip: Clip; time: number; live: boolean; visible: boolean; onSeek: (t: number, play?: boolean) => void }) {
  const lines = clip.transcript;
  const marked = useMemo(() => {
    const tones = new Map(clip.flags.map((f) => [f.id, flagTone(f)]));
    // un marcaj fără semnal cunoscut rămâne „de verificat”, nu roșu
    return lines.map((l) => pieces(l.text, l.marks.map((m) => ({ ...m, tone: tones.get(m.flagId) ?? ("check" as const) }))));
  }, [lines, clip.flags]);

  // rândul care se aude acum; în pauzele dintre rânduri rămâne ultimul
  let active = -1;
  if (live) for (let i = 0; i < lines.length && lines[i].start <= time + 0.15; i++) active = i;

  const box = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);

  useEffect(() => {
    const el = box.current;
    if (!el || active < 0 || !follow || !visible) return;
    const row = el.querySelector<HTMLElement>(`[data-line="${active}"]`);
    if (!row) return;
    const top = row.offsetTop - el.clientHeight * 0.32;
    // la un salt mare, derularea lină ar dura prea mult
    const jump = matchMedia("(prefers-reduced-motion: reduce)").matches || Math.abs(top - el.scrollTop) > el.clientHeight * 2;
    el.scrollTo({ top, behavior: jump ? "auto" : "smooth" });
  }, [active, follow, visible]);

  // funcție stabilă, ca rândurile memorate să nu se redeseneze la fiecare secundă
  const latest = useRef(onSeek);
  latest.current = onSeek;
  const go = useRef((t: number) => {
    setFollow(true);
    latest.current(t, true);
  }).current;

  if (!lines.length)
    return (
      <div>
        <h2 className="text-lg font-semibold max-md:sr-only">Transcriere</h2>
        <p className="mt-1 text-sm text-muted">Nu avem o transcriere pentru acest clip: fie nu se vorbește în el, fie vorbirea nu a fost încă transcrisă.</p>
      </div>
    );

  const has = (tone: string, strong?: boolean) => marked.some((l) => l.some((p) => p.tone === tone && (strong == null || p.strong === strong)));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 pb-2">
        <h2 className="sr-only">Transcriere</h2>
        <p className=" flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {has("solid", true) && <span className="font-semibold text-flag">cuvânt semnalat</span>}
          {has("solid", false) && <span className="font-semibold text-[#e0707b]">propoziție citată</span>}
          {has("check") && <span className="font-semibold text-check underline decoration-check-fill decoration-dotted decoration-2 underline-offset-2">de verificat</span>}
          {lines.some((l) => l.timeEstimated) && <span>Momentele rândurilor sunt estimate.</span>}
        </p>
      </div>
      <div className="relative min-h-0 flex-1">
        <div
          ref={box}
          // doar gesturile omului opresc urmărirea; derularea noastră nu trece prin evenimentele astea
          onWheel={() => setFollow(false)}
          onTouchMove={() => setFollow(false)}
          onKeyDown={(e) => ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(e.key) && setFollow(false)}
          onPointerDown={(e) => e.target === e.currentTarget && setFollow(false)}
          className="relative h-full overflow-y-auto overscroll-contain"
        >
          <ol className="pb-[40%]">
            {lines.map((l, i) => (
              <Row key={i} index={i} start={l.start} parts={marked[i]} state={active < 0 ? "idle" : i === active ? "now" : "off"} onGo={go} />
            ))}
          </ol>
        </div>
        {!follow && active >= 0 && (
          <button onClick={() => setFollow(true)} className="absolute bottom-3 left-1/2 min-h-11 -translate-x-1/2 rounded-full bg-ink px-4 text-sm font-medium whitespace-nowrap text-white hover:bg-ink/85 md:min-h-8 md:text-xs">
            Înapoi la rândul curent
          </button>
        )}
      </div>
    </div>
  );
}

const Row = memo(function Row({ index, start, parts, state, onGo }: { index: number; start: number; parts: Piece[]; state: "idle" | "now" | "off"; onGo: (t: number) => void }) {
  return (
    <li data-line={index}>
      <button
        onClick={() => onGo(start)}
        aria-current={state === "now" ? "true" : undefined}
        title={fmtTime(start)}
        // culoarea, nu opacitatea: marcajele roșii și galbene rămân la fel de vizibile pe rândurile stinse
        className={`block w-full rounded-md py-1 pr-2 text-left text-base leading-snug font-semibold transition-colors duration-300 hover:text-ink focus-visible:-outline-offset-2 ${state === "off" ? "text-[#9297a3]" : "text-ink"}`}
      >
        <MarkedText parts={parts} />
      </button>
    </li>
  );
});
