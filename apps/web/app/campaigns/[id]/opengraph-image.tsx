// Bannerul unei campanii: numele și începutul brief-ului.

import { CampaignDetailDocument } from "@/gql/graphql";
import { TEAM_SIZE } from "@/components/campaigns/risk";
import { COBALT, MUTED, OG_SIZE, OG_TYPE, banner, cut } from "@/lib/og";
import { serverQuery } from "@/lib/ssr";

export const alt = "O campanie pe Brand-Fit";
export const size = OG_SIZE;
export const contentType = OG_TYPE;

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = (await serverQuery(CampaignDetailDocument, { id, k: TEAM_SIZE }))?.campaign;
  return banner(
    <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", padding: "0 56px" }}>
      <span style={{ fontSize: 30, fontWeight: 600, color: COBALT }}>Campanie</span>
      <span style={{ marginTop: 6, fontSize: 64, fontWeight: 700, lineHeight: 1.08, letterSpacing: -1.5 }}>{cut(c?.name ?? "Campanie", 60)}</span>
      {c && <span style={{ marginTop: 22, fontSize: 30, color: MUTED, lineHeight: 1.35 }}>{cut(c.brief, 170)}</span>}
    </div>,
  );
}
