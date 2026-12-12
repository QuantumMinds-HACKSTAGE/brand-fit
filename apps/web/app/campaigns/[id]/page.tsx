import type { Metadata } from "next";
import { cache } from "react";
import { CampaignDetailDocument } from "@/gql/graphql";
import { TEAM_SIZE } from "@/components/campaigns/risk";
import { clip, pageMeta } from "@/lib/meta";
import { seedOf, req, serverQuery } from "@/lib/ssr";
import { Seed } from "../../providers";
import View from "./view";

type Props = { params: Promise<{ id: string }> };

const detail = cache((id: string) => serverQuery(CampaignDetailDocument, { id, k: TEAM_SIZE }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const c = (await detail(id))?.campaign;
  if (!c) return { title: "Campanie" };
  return pageMeta({ title: c.name, description: clip(c.brief), path: `/campaigns/${id}` });
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  return (
    <Seed data={await seedOf([req(CampaignDetailDocument, { id, k: TEAM_SIZE }, await detail(id))])}>
      <View />
    </Seed>
  );
}
