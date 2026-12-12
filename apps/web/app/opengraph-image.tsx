// Bannerul implicit: titlul site-ului și pozele celor mai urmăriți creatori.

import { CreatorSearchDocument } from "@/gql/graphql";
import { COBALT, MUTED, OG_SIZE, OG_TYPE, banner, mediaData } from "@/lib/og";
import { serverQuery } from "@/lib/ssr";

export const alt = "Brand-Fit: verifică influencerii înainte de o colaborare";
export const size = OG_SIZE;
export const contentType = OG_TYPE;
export const dynamic = "force-dynamic";

export default async function Image() {
  const people = [...((await serverQuery(CreatorSearchDocument, {}))?.influencers ?? [])].sort((a, b) => (b.followers ?? 0) - (a.followers ?? 0)).slice(0, 6);
  const photos = (await Promise.all(people.map((p) => mediaData(`/media/avatar/${encodeURIComponent(p.handle)}`)))).filter((x): x is string => !!x);
  return banner(
    <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", padding: "0 56px" }}>
      <span style={{ fontSize: 30, fontWeight: 600, color: COBALT }}>Pentru branduri și agenții</span>
      <span style={{ marginTop: 8, fontSize: 70, fontWeight: 700, lineHeight: 1.08, letterSpacing: -2 }}>Verifică influencerii înainte de o colaborare</span>
      <div style={{ marginTop: 30, display: "flex", alignItems: "center" }}>
        <div style={{ display: "flex" }}>
          {photos.map((src, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={i} src={src} width={84} height={84} style={{ borderRadius: 84, border: "4px solid #fff", marginLeft: i ? -18 : 0, objectFit: "cover" }} alt="" />
          ))}
        </div>
        <span style={{ marginLeft: 24, fontSize: 30, color: MUTED, lineHeight: 1.3, maxWidth: 640 }}>Clipurile lor, ce s-a găsit în ele și cu cine apar, cu dovezi.</span>
      </div>
    </div>,
  );
}
