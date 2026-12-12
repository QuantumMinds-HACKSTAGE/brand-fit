import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { BackgroundCheckDocument, CreatorNetworkDocument, CreatorTopDocument, CreatorVideosDocument, CustomCriteriaDocument, InfluencerPageDocument } from "@/gql/graphql";
import { clip, pageMeta } from "@/lib/meta";
import { seedOf, req, serverQuery } from "@/lib/ssr";
import { fmtCount } from "@/lib/format";
import { Seed } from "../../providers";
import View from "./view";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const top = cache((id: string) => serverQuery(CreatorTopDocument, { id }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const i = (await top(id))?.influencer;
  if (!i) return { title: "Influencer" };
  const name = i.displayName || i.handle;
  const facts = [i.followers != null && `${fmtCount(i.followers)} urmăritori`, `${i.videoCount} clipuri`, i.reviewedClips ? `${i.reviewedClips} citite integral` : null].filter(Boolean).join(", ");
  return pageMeta({
    title: `${name} (@${i.handle})`,
    description: clip(`${facts}. Clipurile, semnalele găsite și rețeaua lui de pe TikTok, cu dovezi.${i.bio ? ` Bio: ${i.bio}` : ""}`),
    image: `/media/avatar/${encodeURIComponent(i.handle)}`,
    imageSize: [720, 720],
    path: `/influencer/${id}`,
  });
}

export default async function Page({ params, searchParams }: Props) {
  const { id } = await params;
  const sp = await searchParams;
  const campaign = typeof sp.campaign === "string" ? sp.campaign : "";
  const base = await serverQuery(InfluencerPageDocument, { id, campaignId: campaign, hasCampaign: !!campaign });
  // fără campanie în adresă, pagina arată scorul pentru prima campanie activă: alegem aici, nu după încărcare
  const first = base?.campaigns[0]?.id;
  if (!campaign && first && base?.influencer?.isAnalyzed) {
    const q = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])));
    q.set("campaign", first);
    redirect(`/influencer/${id}?${q}`);
  }
  if (base && !base.influencer) notFound();
  const campaignId = campaign || null;
  const data = await seedOf([
    req(InfluencerPageDocument, { id, campaignId: campaign, hasCampaign: !!campaign }, base),
    req(CreatorTopDocument, { id }, await top(id)),
    req(CreatorVideosDocument, { id, offset: 0, order: "CONTROVERSY" }),
    req(CreatorNetworkDocument, { id, limit: 50, campaignId }),
    req(BackgroundCheckDocument, { id }),
    req(CustomCriteriaDocument, { id }),
  ]);
  return (
    <Seed data={data}>
      <View />
    </Seed>
  );
}
