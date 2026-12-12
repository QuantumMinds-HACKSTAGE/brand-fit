// Bannerul unui creator: poza, numele și câteva cifre. Fără semnale: o previzualizare trimisă mai departe nu e locul
// pentru afirmații despre un om, ele stau în pagină, cu dovezile lor.

import { CreatorTopDocument } from "@/gql/graphql";
import { fmtCount, fmtPct } from "@/lib/format";
import { Initials, MUTED, OG_SIZE, OG_TYPE, banner, cut, mediaData } from "@/lib/og";
import { serverQuery } from "@/lib/ssr";

export const alt = "Profilul unui creator pe Brand-Fit";
export const size = OG_SIZE;
export const contentType = OG_TYPE;

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const i = (await serverQuery(CreatorTopDocument, { id }))?.influencer;
  const name = i ? i.displayName || i.handle : "Creator";
  const photo = i ? await mediaData(`/media/avatar/${encodeURIComponent(i.handle)}`) : null;
  const facts = i
    ? [
        i.followers != null && [fmtCount(i.followers), "urmăritori"],
        i.metrics?.medianViews != null && [fmtCount(i.metrics.medianViews), "vizualizări pe clip"],
        i.metrics?.engagementRate != null && [fmtPct(i.metrics.engagementRate), "engagement"],
        [String(i.videoCount), "clipuri analizate"],
      ].filter((x): x is [string, string] => !!x)
    : [];
  return banner(
    <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 52, padding: "0 56px" }}>
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photo} width={300} height={300} style={{ borderRadius: 300, objectFit: "cover" }} alt="" />
      ) : (
        <Initials name={name} size={300} />
      )}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
        <span style={{ fontSize: 66, fontWeight: 700, lineHeight: 1.05, letterSpacing: -1.5 }}>{cut(name, 26)}</span>
        {i && <span style={{ marginTop: 6, fontSize: 32, color: MUTED }}>@{i.handle} pe TikTok</span>}
        <div style={{ marginTop: 34, display: "flex", flexWrap: "wrap", gap: "18px 40px" }}>
          {facts.map(([v, l]) => (
            <div key={l} style={{ display: "flex", flexDirection: "column" }}>
              <span style={{ fontSize: 44, fontWeight: 600 }}>{v}</span>
              <span style={{ fontSize: 22, color: MUTED }}>{l}</span>
            </div>
          ))}
        </div>
      </div>
    </div>,
  );
}
