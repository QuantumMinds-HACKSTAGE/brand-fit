import type { Metadata } from "next";
import { cache } from "react";
import { VideoPageDocument } from "@/gql/graphql";
import { categoryLabel, flagTone } from "@/lib/flags";
import { fmtCount, fmtDate } from "@/lib/format";
import { clip, pageMeta } from "@/lib/meta";
import { seedOf, req, serverQuery } from "@/lib/ssr";
import { Seed } from "../../providers";
import View from "./view";

type Props = { params: Promise<{ id: string }> };

const video = cache((id: string) => serverQuery(VideoPageDocument, { id }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const v = (await video(id))?.video;
  if (!v) return { title: "Clip" };
  const who = v.influencer.displayName || v.influencer.handle;
  const views = Number((v.metrics as { views?: number } | null)?.views ?? 0);
  // doar semnalele confirmate sau citate se numesc în rezumat; cele de verificat nu sunt fapte
  const found = [...new Set(v.flags.filter((f) => flagTone(f) === "solid").map((f) => categoryLabel(f.category).toLowerCase()))];
  const lead = [`Clip de ${who} (@${v.influencer.handle}), ${fmtDate(v.postedAt)}`, views ? `${fmtCount(views)} vizualizări` : null].filter(Boolean).join(", ");
  return pageMeta({
    title: `${v.about ? clip(v.about, 70) : "Clip"} | @${v.influencer.handle}`,
    description: clip(`${lead}.${found.length ? ` Semnale găsite: ${found.join(", ")}.` : ""} ${v.caption ?? ""}`),
    image: v.coverUrl,
    imageSize: [720, 1280],
    path: `/video/${id}`,
  });
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  return (
    <Seed data={await seedOf([req(VideoPageDocument, { id }, await video(id))])}>
      <View />
    </Seed>
  );
}
