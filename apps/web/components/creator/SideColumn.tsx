"use client";

// Coloana de lângă clipuri: cu cine are legături influencerul, ce semnale apar și pe cine contactează cel mai des.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "urql";
import { CreatorNetworkDocument, CreatorTopDocument } from "@/gql/graphql";
import { useRefetchOnActivity } from "@/components/activity/ActivityContext";
import { Row } from "@/components/network/Evidence";
import { FlagStats } from "@/components/network/FlagStats";
import type { Selection } from "@/components/network/GraphCanvas";
import { NetworkModal } from "@/components/network/NetworkModal";
import { NetworkPreview } from "@/components/network/NetworkPreview";
import { buildNetwork, plural } from "@/components/network/model";
import { ErrorBox } from "@/components/ui";

const TOP = 6;

/** Fereastra ocupă o poziție în istoric, ca butonul „înapoi” al telefonului să o închidă, nu să părăsească pagina. */
function useModalHistory(influencerId: string) {
  const [open, setOpen] = useState<{ initial: Selection | null } | null>(null);
  const show = useCallback((initial: Selection | null) => {
    window.history.pushState({ ...window.history.state, networkModal: true }, "");
    setOpen({ initial });
  }, []);
  const close = useCallback(() => {
    if (window.history.state?.networkModal) window.history.back();
    else setOpen(null);
  }, []);
  useEffect(() => {
    if (!open) return;
    const pop = () => setOpen(null);
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [open]);
  // un link din fereastră duce la alt influencer: fereastra nu are ce căuta acolo
  useEffect(() => setOpen(null), [influencerId]);
  return { open, show, close };
}

export function SideColumn({ influencerId, campaignId }: { influencerId: string; campaignId: string | null }) {
  const [{ data, fetching, error }, refetch] = useQuery({ query: CreatorNetworkDocument, variables: { id: influencerId, limit: 50, campaignId } });
  useRefetchOnActivity(refetch);
  // aceleași variabile ca antetul paginii, deci fără o cerere în plus
  const [{ data: top }] = useQuery({ query: CreatorTopDocument, variables: { id: influencerId } });
  const { open, show, close } = useModalHistory(influencerId);

  const net = useMemo(() => (data?.influencer ? buildNetwork(data.influencer) : null), [data]);
  const inf = top?.influencer;
  const contacted = useMemo(
    () =>
      (net?.contacts ?? [])
        .filter((c) => c.link.collaborations + c.link.mentions > 0)
        .sort((a, b) => b.link.collaborations + b.link.mentions - (a.link.collaborations + a.link.mentions))
        .slice(0, TOP),
    [net],
  );
  const ads = inf?.videos.filter((v) => v.adLabel).length ?? 0;

  return (
    <aside className="min-w-0 space-y-9">
      <section>
        <h2 className="mb-3 text-lg font-semibold text-ink">Cu cine are legături</h2>
        <ErrorBox error={error} />
        {!net && fetching && <div className="h-[300px] animate-pulse rounded-2xl bg-wash" aria-label="Se încarcă" />}
        {net &&
          (net.contacts.length ? (
            <NetworkPreview net={net} onOpen={() => show(null)} />
          ) : (
            <p className="text-sm text-muted">
              {inf && inf.videoCount === 0 ? "Nu avem clipuri de la acest cont, deci nu știm cu cine colaborează." : "Nicio colaborare, mențiune sau sunet comun cu alte conturi în clipurile pe care le avem."}
            </p>
          ))}
      </section>

      {inf && <FlagStats counts={inf.flagCounts} reviewed={inf.reviewedClips} total={inf.videoCount} influencerId={influencerId} />}

      {contacted.length > 0 && (
        <section>
          <h2 className="mb-1 text-lg font-semibold text-ink">Conturile cu care apare cel mai des</h2>
          <ul>
            {contacted.map((c) => (
              <Row key={c.node.id} node={c.node} link={c.link} onClick={() => show({ type: "node", id: c.node.id })} />
            ))}
          </ul>
        </section>
      )}

      {inf && inf.videoCount > 0 && (
        <section>
          <h2 className="text-lg font-semibold text-ink">Reclame marcate</h2>
          <p className="mt-1 text-sm text-muted">
            {ads ? (
              <>
                <span className="font-medium text-ink">{ads}</span> din {plural(inf.videoCount, "clip", "clipuri")} ({share(ads / inf.videoCount)}) au eticheta de reclamă pusă pe TikTok.
              </>
            ) : (
              `Niciunul din ${plural(inf.videoCount, "clip", "clipuri")} nu are eticheta de reclamă pusă pe TikTok. Reclamele neetichetate nu se numără aici.`
            )}
          </p>
        </section>
      )}

      {net && open && <NetworkModal net={net} campaignId={campaignId} initial={open.initial} onClose={close} />}
    </aside>
  );
}

const share = (x: number) => (x < 0.01 ? "sub 1%" : `${Math.round(x * 100)}%`);
