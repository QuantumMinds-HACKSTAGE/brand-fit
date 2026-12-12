"use client";

// Acțiunile din capul paginii: actualizarea contului și procesarea unui clip nou.

import { useMutation } from "urql";
import { ProcessVideoDocument, RefreshInfluencerDocument } from "@/gql/graphql";
import { useActivity } from "@/components/activity/ActivityContext";
import { Button, ErrorBox } from "@/components/ui";
import { ProcessDiff, handlesOf, type Inf } from "./Details";

export function CreatorActions({ inf, campaigns }: { inf: Inf; campaigns: { id: string; name: string }[] }) {
  const { run } = useActivity();
  const [refreshing, refresh] = useMutation(RefreshInfluencerDocument);
  const [processing, processVideo] = useMutation(ProcessVideoDocument);
  if (!inf.isAnalyzed) return null;
  const pending = inf.videos.filter((v) => !v.processed).sort((a, b) => a.postedAt.localeCompare(b.postedAt));
  const busy = run?.status === "RUNNING";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 md:justify-end">
        {pending.length > 0 && (
          <Button variant="secondary" loading={processing.fetching} onClick={() => processVideo({ id: pending[0].id })}>
            Procesează clip nou ({pending.length})
          </Button>
        )}
        <Button variant="secondary" loading={refreshing.fetching} disabled={busy} onClick={() => refresh({ id: inf.id })} title="Verifică acum contul: clipuri noi, dosar, graf, scoruri">
          {busy ? "Monitorizare în curs" : "Actualizează"}
        </Button>
      </div>
      <ErrorBox error={refreshing.error ?? processing.error} />
      {processing.data && <ProcessDiff result={processing.data.processVideo} handles={handlesOf(inf)} campaigns={campaigns} />}
    </div>
  );
}
