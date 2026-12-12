"use client";

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo } from "react";
import { useQuery } from "urql";
import { InfluencerPageDocument } from "@/gql/graphql";
import { useRefetchOnActivity } from "@/components/activity/ActivityContext";
import { CreatorActions } from "@/components/creator/CreatorActions";
import { CreatorTop } from "@/components/creator/CreatorTop";
import { Alerts, ExternalAccount, Neighbors, Pipeline, ScoreCard, handlesOf } from "@/components/creator/Details";
import { SideColumn } from "@/components/creator/SideColumn";
import { VideoGrid } from "@/components/creator/VideoGrid";
import { ClipSearch } from "@/components/dossier/ClipSearch";
import { DossierView } from "@/components/dossier/DossierView";
import { BackgroundCheckCard } from "@/components/influencers/BackgroundCheckCard";
import { ErrorBox, Loading, SeverityBadge } from "@/components/ui";
import { fmtAgo } from "@/lib/format";

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <InfluencerPage />
    </Suspense>
  );
}

function InfluencerPage() {
  const { id } = useParams<{ id: string }>();
  const sp = useSearchParams();
  const router = useRouter();
  const alertId = sp.get("alert");

  const [{ data, fetching, error }, refetch] = useQuery({
    query: InfluencerPageDocument,
    variables: { id, campaignId: sp.get("campaign") ?? "", hasCampaign: !!sp.get("campaign") },
  });
  useRefetchOnActivity(refetch);

  // fără campanie în URL: prima campanie activă, ca scorul să fie vizibil
  const campaigns = data?.campaigns ?? [];
  const campaignId = sp.get("campaign") ?? campaigns[0]?.id ?? null;
  useEffect(() => {
    if (sp.get("campaign") || !campaignId) return;
    const p = new URLSearchParams(sp.toString());
    p.set("campaign", campaignId);
    router.replace(`/influencer/${id}?${p}`);
  }, [sp, campaignId, id, router]);

  const inf = data?.influencer;
  const alert = inf?.alerts.find((a) => a.id === alertId);
  const highlight = useMemo(() => {
    const ids = (alert?.details as { criterion_ids?: string[] } | undefined)?.criterion_ids;
    return new Set(ids ?? []);
  }, [alert]);
  const customId = (alert?.details as { custom_criterion_id?: number | string } | undefined)?.custom_criterion_id;
  const videoUrls = useMemo(() => new Map((inf?.videos ?? []).map((v) => [v.id, v.url])), [inf]);
  const handles = useMemo(() => handlesOf(inf), [inf]);

  if (fetching && !data) return <Loading />;
  if (error) return <div className="p-6"><ErrorBox error={error} /></div>;
  if (!inf) return <p className="p-6 text-muted">Influencerul nu există.</p>;

  const setCampaign = (c: string) => {
    const p = new URLSearchParams(sp.toString());
    p.set("campaign", c);
    router.replace(`/influencer/${id}?${p}`, { scroll: false });
  };
  const search = <ClipSearch influencerId={inf.id} handle={inf.handle} highlightCriterionId={customId != null ? String(customId) : null} />;

  return (
    <div className="mx-auto max-w-[1440px] space-y-8 px-4 py-6 md:px-6 md:py-8">
      {alert && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm">
          <SeverityBadge severity={alert.severity} />
          <span className="font-medium text-slate-900">{alert.title}</span>
          <span className="text-slate-500">{fmtAgo(alert.createdAt)}</span>
          {alert.videos.map((v, i) => (
            <a key={v.id} href={v.url} target="_blank" rel="noreferrer" className="text-sky-700 hover:underline">
              clip {i + 1} ↗
            </a>
          ))}
        </div>
      )}

      <CreatorTop id={inf.id} actions={<CreatorActions inf={inf} campaigns={campaigns} />} />

      {inf.isAnalyzed && (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
          <VideoGrid influencerId={inf.id} />
          <SideColumn influencerId={inf.id} campaignId={campaignId} />
        </div>
      )}

      {!inf.isAnalyzed && !inf.tracked && <ExternalAccount inf={inf} onTracked={() => refetch({ requestPolicy: "network-only" })} />}
      {!inf.isAnalyzed && inf.tracked && (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-8">
            <Pipeline inf={inf} />
            <BackgroundCheckCard influencerId={inf.id} />
            {search}
          </div>
          <Neighbors inf={inf} />
        </div>
      )}

      {inf.isAnalyzed && (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-8">
            <BackgroundCheckCard influencerId={inf.id} />
            <DossierView profile={inf.profile} entries={inf.dossier} highlight={highlight} />
            {search}
          </div>
          <div className="space-y-8">
            {campaignId && inf.score && (
              <ScoreCard campaignId={campaignId} campaigns={campaigns} onCampaign={setCampaign} inf={inf} handles={handles} videoUrls={videoUrls} />
            )}
            <Neighbors inf={inf} />
            <Alerts inf={inf} />
          </div>
        </div>
      )}
    </div>
  );
}
