// Bannerul unui clip: coperta, creatorul, despre ce e clipul, semnalele și cifrele lui. Semnalele neverificate apar
// galbene, cu „de verificat” scris; logo-urile și simbolurile religioase (doar informative) nu apar.

import { VideoPageDocument } from "@/gql/graphql";
import { categoryLabel, flagTone, fmtTime } from "@/lib/flags";
import { fmtCount, fmtDate } from "@/lib/format";
import { MUTED, OG_SIZE, OG_TYPE, SignalChip, Stat, banner, cut, mediaData } from "@/lib/og";
import { serverQuery } from "@/lib/ssr";

export const alt = "Analiza unui clip pe Brand-Fit";
export const size = OG_SIZE;
export const contentType = OG_TYPE;

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = (await serverQuery(VideoPageDocument, { id }))?.video;
  const [cover, avatar] = await Promise.all([mediaData(v?.coverUrl), v ? mediaData(`/media/avatar/${encodeURIComponent(v.influencer.handle)}`) : null]);
  const m = (v?.metrics ?? {}) as { views?: number; likes?: number; comments?: number; shares?: number; saves?: number };
  // o categorie e „confirmată” dacă are măcar un semnal confirmat sau citat
  const cats = new Map<string, boolean>();
  for (const f of v?.flags ?? []) {
    const t = flagTone(f);
    if (t === "info") continue;
    cats.set(f.category, (cats.get(f.category) ?? false) || t === "solid");
  }
  const chips = [...cats].sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, 5);
  const stats = [
    m.views && [fmtCount(m.views), "vizualizări"],
    m.likes && [fmtCount(m.likes), "aprecieri"],
    m.comments && [fmtCount(m.comments), "comentarii"],
    m.shares && [fmtCount(m.shares), "distribuiri"],
    m.saves && [fmtCount(m.saves), "salvări"],
    v?.durationSeconds && [fmtTime(v.durationSeconds), "durată"],
  ].filter(Boolean) as [string, string][];
  return banner(
    <div style={{ flex: 1, display: "flex", gap: 36, padding: "30px 52px 26px" }}>
      {cover ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={cover} width={240} height={426} style={{ borderRadius: 16, objectFit: "cover" }} alt="" />
      ) : (
        <div style={{ width: 240, height: 426, borderRadius: 16, background: "#f5f6f8" }} />
      )}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", minWidth: 0 }}>
        {v && (
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            {avatar && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatar} width={56} height={56} style={{ borderRadius: 56, objectFit: "cover" }} alt="" />
            )}
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span style={{ fontSize: 28, fontWeight: 600, lineHeight: 1.1 }}>{cut(v.influencer.displayName || v.influencer.handle, 28)}</span>
              <span style={{ fontSize: 21, color: MUTED }}>
                @{v.influencer.handle}, {fmtDate(v.postedAt)}
              </span>
            </div>
          </div>
        )}
        <span style={{ marginTop: 14, fontSize: 36, fontWeight: 700, lineHeight: 1.15, letterSpacing: -0.5 }}>{cut(v?.about ?? v?.caption ?? "Clip TikTok", 105)}</span>
        {chips.length > 0 && (
          <div style={{ marginTop: 16, display: "flex", flexWrap: "wrap", gap: 10 }}>
            {chips.map(([c, solid]) => (
              <SignalChip key={c} label={categoryLabel(c)} check={!solid} />
            ))}
          </div>
        )}
        <div style={{ marginTop: 22, display: "flex", flexWrap: "wrap", rowGap: 10 }}>
          {stats.map(([n, l]) => (
            <div key={l} style={{ width: "33%", display: "flex" }}>
              <Stat value={n} label={l} big={34} />
            </div>
          ))}
        </div>
      </div>
    </div>,
  );
}
