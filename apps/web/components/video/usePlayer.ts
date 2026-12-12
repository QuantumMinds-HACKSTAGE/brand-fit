"use client";

// Starea playerului. Cam 90% din clipuri sunt HEVC, pe care multe browsere nu îl decodează: atunci trecem singuri
// la varianta H.264, pe care API-ul o face la prima cerere (10–60 s), și păstrăm poziția la care era omul.

import { useCallback, useEffect, useRef, useState } from "react";

type Mode = "direct" | "preparing" | "h264" | "failed";

const PREPARE_LIMIT_MS = 5 * 60_000;

export function usePlayer(url: string | null, fallbackDuration: number | null) {
  const ref = useRef<HTMLVideoElement>(null);
  const [mode, setMode] = useState<Mode>("direct");
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [muted, setMuted] = useState(false);
  const [started, setStarted] = useState(false);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [duration, setDuration] = useState(fallbackDuration ?? 0);
  // ce a cerut omul cât timp clipul nu era gata
  const want = useRef({ time: 0, play: false });

  const ready = () => (ref.current?.readyState ?? 0) >= 1 && ref.current!.videoWidth > 0;

  const fallback = useCallback(() => {
    const v = ref.current;
    if (v && v.currentTime > 0) want.current.time = v.currentTime;
    if (v && !v.paused) want.current.play = true;
    v?.pause();
    setPlaying(false);
    setMode((m) => (m === "direct" ? "preparing" : "failed"));
  }, []);

  // cerem un singur octet: răspunsul vine abia când conversia e gata. Un proxy poate renunța înainte; conversia continuă, deci reîncercăm
  useEffect(() => {
    if (mode !== "preparing" || !url) return;
    const abort = new AbortController();
    const since = Date.now();
    const ask = async () => {
      while (!abort.signal.aborted) {
        try {
          const r = await fetch(`${url}?h264=1`, { headers: { range: "bytes=0-0" }, signal: abort.signal });
          if (r.ok) return setMode("h264");
          if (r.status === 404) return setMode("failed");
        } catch {
          if (abort.signal.aborted) return;
        }
        if (Date.now() - since > PREPARE_LIMIT_MS) return setMode("failed");
        await new Promise((r) => setTimeout(r, 2500));
      }
    };
    void ask();
    return () => abort.abort();
  }, [mode, url]);

  const play = useCallback(() => {
    // refuzat dacă a trecut prea mult de la atingere (iOS): rămâne pe pauză, cu butonul la vedere
    ref.current?.play().catch(() => setPlaying(false));
  }, []);

  // iOS cu baterie puțină nu încarcă nimic înainte de play(), iar play() trebuie cerut chiar din atingere
  const startLoading = useCallback((v: HTMLVideoElement) => {
    setWaiting(true);
    if (v.hasAttribute("src")) v.play().catch(() => {});
  }, []);

  const seek = useCallback(
    (t: number, andPlay = false) => {
      const v = ref.current;
      setTime(t);
      setStarted(true);
      want.current = { time: t, play: want.current.play || andPlay };
      if (!v) return;
      if (!ready()) {
        if (want.current.play) startLoading(v);
        return;
      }
      v.currentTime = t;
      if (andPlay && v.paused) play();
    },
    [play, startLoading],
  );

  const toggle = useCallback(() => {
    const v = ref.current;
    if (!v) return;
    if (!ready()) {
      want.current.play = !want.current.play;
      if (want.current.play) startLoading(v);
      else {
        setWaiting(false);
        v.pause();
      }
      return;
    }
    if (v.paused) play();
    else v.pause();
  }, [play, startLoading]);

  // rAF, nu timeupdate: evenimentul vine doar de 4 ori pe secundă și dreptunghiurile ar întârzia
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = -1;
    const step = () => {
      const t = ref.current?.currentTime ?? 0;
      if (Math.abs(t - last) > 0.08) setTime((last = t));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const src = !url || mode === "preparing" || mode === "failed" ? undefined : mode === "h264" ? `${url}?h264=1` : url;

  const media = {
    ref,
    src,
    muted,
    playsInline: true,
    preload: "metadata" as const,
    onLoadedMetadata: () => {
      const v = ref.current!;
      // Chrome fără HEVC redă doar sunetul: lățimea rămâne 0
      if (!v.videoWidth) return fallback();
      setSize({ w: v.videoWidth, h: v.videoHeight });
      if (Number.isFinite(v.duration)) setDuration(v.duration);
      if (want.current.time > 0) v.currentTime = want.current.time;
      if (want.current.play) play();
      want.current.play = false;
    },
    onError: () => src && fallback(),
    onPlay: () => {
      setPlaying(true);
      setStarted(true);
    },
    onPause: () => setPlaying(false),
    onEnded: () => setPlaying(false),
    onWaiting: () => setWaiting(true),
    onPlaying: () => setWaiting(false),
    onCanPlay: () => setWaiting(false),
    onSeeked: () => ref.current && setTime(ref.current.currentTime),
  };

  return { media, mode: url ? mode : ("photo" as const), time, playing, waiting, muted, started, size, duration, seek, toggle, toggleMuted: () => setMuted((m) => !m), retry: () => setMode("preparing") };
}

export type Player = ReturnType<typeof usePlayer>;
