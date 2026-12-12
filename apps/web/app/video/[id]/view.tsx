"use client";

import { useParams } from "next/navigation";
import { useQuery } from "urql";
import { ErrorBox, Loading } from "@/components/ui";
import { VideoView } from "@/components/video/VideoView";
import { VideoPageDocument } from "@/gql/graphql";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  // cache-first: o a doua cerere ar schimba obiectele în timpul redării, fără date noi
  const [{ data, fetching, error }, refetch] = useQuery({ query: VideoPageDocument, variables: { id }, requestPolicy: "cache-first" });
  if (data?.video) return <VideoView key={data.video.id} clip={data.video} />;
  if (fetching) return <Loading label="Se încarcă clipul…" />;
  if (error)
    return (
      <div className="space-y-3 p-6">
        <ErrorBox error={error} />
        <button onClick={() => refetch({ requestPolicy: "network-only" })} className="min-h-11 text-sm font-medium text-cobalt">
          Încearcă din nou
        </button>
      </div>
    );
  return <p className="p-6 text-muted">Clipul nu există.</p>;
}
