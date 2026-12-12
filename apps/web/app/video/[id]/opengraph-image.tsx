// Bannerul unui clip: coperta, creatorul, despre ce e clipul și cifrele lui. Semnalele numite sunt doar cele confirmate
// sau citate exact; cele „de verificat” nu apar în previzualizare.

import { VideoPageDocument } from "@/gql/graphql";
import { categoryLabel, flagTone } from "@/lib/flags";
import { fmtCount, fmtDate } from "@/lib/format";
import { FLAG, MUTED, OG_SIZE, OG_TYPE, banner, cut, mediaData } from "@/lib/og";
import { serverQuery } from "@/lib/ssr";

export const alt = "Analiza unui clip pe Brand-Fit";
export const size = OG_SIZE;
export const contentType = OG_TYPE;

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = (await serverQuery(VideoPageDocument, { id }))?.video;
  const [cover, avatar] = await Promise.all([mediaData(v?.coverUrl), v ? mediaData(`/media/avatar/${encodeURIComponent(v.influencer.handle)}`) : null]);
  const m = (v?.metrics ?? {}) as { views?: number; likes?: number; comments?: number };
  const found = v ? [...new Set(v.flags.filter((f) => flagTone(f) === "solid").map((f) => categoryLabel(f.category)))].slice(0, 3) : [];
  const stats = [m.views && [fmtCount(m.views), "vizualizări"], m.likes && [fmtCount(m.likes), "aprecieri"], m.comments && [fmtCount(m.comments), "comentarii"]].filter((x): x is [string, string] => !!x);
  return banner(
    <div style={{ flex: 1, display: "flex", gap: 44, padding: "36px 56px 32px" }}>
      {cover ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={cover} width={224} height={398} style={{ borderRadius: 18, objectFit: "cover" }} alt="" />
      ) : (
        <div style={{ width: 224, height: 398, borderRadius: 18, background: "#f5f6f8" }} />
      )}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
        {v && (
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            {avatar && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatar} width={64} height={64} style={{ borderRadius: 64, objectFit: "cover" }} alt="" />
            )}
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span style={{ fontSize: 30, fontWeight: 600 }}>{cut(v.influencer.displayName || v.influencer.handle, 28)}</span>
              <span style={{ fontSize: 22, color: MUTED }}>
                @{v.influencer.handle}, {fmtDate(v.postedAt)}
              </span>
            </div>
          </div>
        )}
        <span style={{ marginTop: 24, fontSize: 42, fontWeight: 700, lineHeight: 1.16, letterSpacing: -0.5 }}>{cut(v?.about ?? v?.caption ?? "Clip TikTok", 110)}</span>
        <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: 18 }}>
          {found.length > 0 && (
            <div style={{ display: "flex", gap: 12 }}>
              {found.map((f) => (
                <span key={f} style={{ fontSize: 22, fontWeight: 600, color: FLAG, background: "#fdecee", borderRadius: 999, padding: "6px 18px" }}>
                  {f}
                </span>
              ))}
            </div>
          )}
          <div style={{ display: "flex", gap: 40 }}>
            {stats.map(([n, l]) => (
              <div key={l} style={{ display: "flex", flexDirection: "column" }}>
                <span style={{ fontSize: 36, fontWeight: 600 }}>{n}</span>
                <span style={{ fontSize: 20, color: MUTED }}>{l}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>,
  );
}
