"use client";

// Datele secțiunii de sus. Pe lângă CreatorTop sunt două interogări ușoare, încărcate după, ca secțiunea să apară imediat:
// siguranța semnalelor pe clip (controversy singur nu spune dacă semnalul e confirmat) și cifrele celorlalți creatori.

import { useMemo } from "react";
import { gql, useQuery } from "urql";
import type { CreatorTopQuery } from "@/gql/graphql";
import { flagTone } from "@/lib/flags";

export type TopInf = NonNullable<CreatorTopQuery["influencer"]>;

const SignalsDocument = gql<
  { influencer: { id: string; videos: { id: string; reviewed: boolean; flags: { status: string; weight: number }[] }[] } | null },
  { id: string }
>`
  query CreatorTopSignals($id: ID!) {
    influencer(id: $id) {
      id
      videos(limit: 5000) { id reviewed flags { status weight } }
    }
  }
`;

const PeersDocument = gql<{ influencers: Peer[] }, Record<string, never>>`
  query CreatorTopPeers {
    influencers { id handle displayName followers videoCount isAnalyzed metrics { medianViews engagementRate postsPerWeek } }
  }
`;

export type Peer = {
  id: string;
  handle: string;
  displayName: string | null;
  followers: number | null;
  videoCount: number;
  isAnalyzed: boolean;
  metrics: { medianViews: number | null; engagementRate: number | null; postsPerWeek: number | null } | null;
};

/** solid = confirmat sau citat exact, check = de verificat, marked = are semnale dar siguranța lor nu s-a putut citi, unknown = starea încă nu s-a încărcat. */
export type ClipTone = "solid" | "check" | "marked" | "none" | "unread" | "unknown";
export type Clip = { id: string; t: number; views: number; caption: string; coverUrl: string | null; ad: boolean; tone: ClipTone };

export const TONE_TEXT: Record<ClipTone, string> = {
  solid: "semnal confirmat sau citat",
  check: "semnal de verificat",
  marked: "clip cu semnale",
  none: "citit, fără semnale găsite",
  unread: "necitit încă",
  unknown: "starea semnalelor nu e încărcată",
};
export const TONE_FILL: Record<ClipTone, string> = { solid: "#d62839", check: "#e9a23b", marked: "#15171c", none: "#2f5bea", unread: "#a3afc8", unknown: "#2f5bea" };

export function useClips(inf: TopInf | undefined | null) {
  const [{ data, error }] = useQuery({ query: SignalsDocument, variables: { id: inf?.id ?? "" }, pause: !inf?.isAnalyzed || !inf.videos.length });
  return useMemo(() => {
    const ready = !!data?.influencer && data.influencer.id === inf?.id;
    const byId = new Map((ready ? data!.influencer!.videos : []).map((v) => [v.id, v]));
    const toneOf = (id: string, controversy: number): ClipTone => {
      const s = byId.get(id);
      if (!s) return error && controversy > 0 ? "marked" : "unknown";
      const tones = s.flags.map(flagTone);
      if (tones.includes("solid")) return "solid";
      if (tones.includes("check")) return "check";
      return s.reviewed ? "none" : "unread";
    };
    const all = (inf?.videos ?? []).map((v) => {
      const views = Number((v.metrics as { views?: number } | null)?.views);
      return { id: v.id, t: Date.parse(v.postedAt), views: Number.isFinite(views) ? views : 0, caption: (v.caption ?? "").trim(), coverUrl: v.coverUrl ?? null, ad: v.adLabel, tone: toneOf(v.id, v.controversy) };
    });
    const clips: Clip[] = all.filter((c) => Number.isFinite(c.t)).sort((a, b) => a.t - b.t);
    return { clips, ready };
  }, [inf, data, error]);
}

export function usePeers(enabled: boolean) {
  const [{ data }] = useQuery({ query: PeersDocument, variables: {}, pause: !enabled });
  return data?.influencers ?? null;
}

/** Cifrele comparabile ale unui cont; zero înseamnă „nu știm” când nu există clipuri sau numărul lipsește. */
export function figuresOf(i: Pick<Peer, "followers" | "videoCount" | "isAnalyzed" | "metrics">) {
  const has = i.isAnalyzed && i.videoCount > 0;
  return {
    followers: i.followers || null,
    views: (has && i.metrics?.medianViews) || null,
    engagement: (has && i.metrics?.engagementRate) || null,
    posts: has ? (i.metrics?.postsPerWeek ?? null) : null,
  };
}
