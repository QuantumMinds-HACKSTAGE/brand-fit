import type { Metadata } from "next";
import { CampaignDetailDocument, CampaignsDocument } from "@/gql/graphql";
import { TEAM_SIZE } from "@/components/campaigns/risk";
import { seedOf, req, serverQuery } from "@/lib/ssr";
import { Seed } from "../providers";
import View from "./view";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campanii", description: "Campaniile brandului, cu clasamentul creatorilor potriviți și condițiile excluse." };

export default async function Page() {
  const list = await serverQuery(CampaignsDocument, {});
  const data = await seedOf([req(CampaignsDocument, {}, list), ...(list?.campaigns ?? []).map((c) => req(CampaignDetailDocument, { id: c.id, k: TEAM_SIZE }))]);
  return (
    <Seed data={data}>
      <View />
    </Seed>
  );
}
