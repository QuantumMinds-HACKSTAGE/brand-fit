// Bannerul unui creator: poza, numele, cifrele și semnalele găsite. Semnalele neverificate apar și ele, dar galbene și
// cu „de verificat” scris, ca să nu se citească drept fapte.

import { CreatorTopDocument } from "@/gql/graphql";
import { categoryLabel } from "@/lib/flags";
import { fmtCount, fmtPct } from "@/lib/format";
import { Initials, MUTED, OG_SIZE, OG_TYPE, SignalChip, Stat, banner, cut, mediaData } from "@/lib/og";
import { serverQuery } from "@/lib/ssr";

export const alt = "Profilul unui creator pe Brand-Fit";
export const size = OG_SIZE;
export const contentType = OG_TYPE;

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const i = (await serverQuery(CreatorTopDocument, { id }))?.influencer;
  const name = i ? i.displayName || i.handle : "Creator";
  const photo = i ? await mediaData(`/media/avatar/${encodeURIComponent(i.handle)}`) : null;
  const m = i?.metrics;
  const stats = i
    ? ([
        i.followers != null && [fmtCount(i.followers), "urmăritori"],
        m?.medianViews != null && [fmtCount(m.medianViews), "vizualizări mediane"],
        m?.engagementRate != null && [fmtPct(m.engagementRate), "engagement"],
        m?.postsPerWeek != null && [m.postsPerWeek.toFixed(1).replace(".", ","), "clipuri pe săptămână"],
        [fmtCount(i.videoCount), "clipuri analizate"],
        [fmtCount(i.flaggedClips), "clipuri cu semnale"],
      ].filter(Boolean) as [string, string][])
    : [];
  // întâi cele confirmate, apoi cele de verificat; cât încap pe două rânduri
  const chips = [...(i?.flagCounts ?? [])]
    .sort((a, b) => Number(b.clips > 0) - Number(a.clips > 0) || b.clips + b.toCheck - (a.clips + a.toCheck))
    .slice(0, 7);
  return banner(
    <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 40, padding: "26px 52px" }}>
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photo} width={250} height={250} style={{ borderRadius: 250, objectFit: "cover" }} alt="" />
      ) : (
        <Initials name={name} size={250} />
      )}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
        <span style={{ fontSize: 56, fontWeight: 700, lineHeight: 1, letterSpacing: -1.5 }}>{cut(name, 26)}</span>
        {i && (
          <span style={{ marginTop: 4, fontSize: 26, color: MUTED }}>
            @{i.handle} pe TikTok{i.reviewedClips ? `, ${fmtCount(i.reviewedClips)} clipuri citite integral` : ""}
          </span>
        )}
        <div style={{ marginTop: 20, display: "flex", flexWrap: "wrap", rowGap: 14 }}>
          {stats.map(([v, l]) => (
            <div key={l} style={{ width: "33%", display: "flex" }}>
              <Stat value={v} label={l} big={38} />
            </div>
          ))}
        </div>
        {chips.length > 0 ? (
          <div style={{ marginTop: 20, display: "flex", flexWrap: "wrap", gap: 10 }}>
            {chips.map((c) => (
              <SignalChip key={c.category} label={categoryLabel(c.category)} count={c.clips || c.toCheck} check={c.clips === 0} />
            ))}
          </div>
        ) : (
          i && <span style={{ marginTop: 20, fontSize: 22, color: MUTED }}>Nu am găsit semnale în clipurile citite.</span>
        )}
      </div>
    </div>,
  );
}
