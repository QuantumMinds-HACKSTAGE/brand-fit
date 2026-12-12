import type { Metadata } from "next";
import { InfluencersPageDocument } from "@/gql/graphql";
import { seedOf, req } from "@/lib/ssr";
import { Seed } from "./providers";
import View from "./view";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { absolute: "Brand-Fit: influenceri verificați, cu dovezi din clipuri" } };

export default async function Page() {
  return (
    <Seed data={await seedOf([req(InfluencersPageDocument, {})])}>
      <View />
    </Seed>
  );
}
