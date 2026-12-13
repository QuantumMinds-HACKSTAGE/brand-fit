"use client";

// Lista campaniilor: fiecare cu fețele echipei propuse. Fără nicio campanie, pagina e direct formularul de brief.

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "urql";
import { CampaignDetailDocument, CampaignsDocument, type CampaignsQuery } from "@/gql/graphql";
import { BriefForm } from "@/components/campaigns/BriefForm";
import { Modal } from "@/components/campaigns/Modal";
import { TEAM_SIZE, isExcluded } from "@/components/campaigns/risk";
import { CreatorPhoto } from "@/components/home/CreatorPhoto";
import { count } from "@/components/home/signals";
import { Button, ErrorBox } from "@/components/ui";
import { fmtDate } from "@/lib/format";

export default function CampaignsPage() {
  const [{ data, fetching, error }] = useQuery({ query: CampaignsDocument, requestPolicy: "cache-and-network" });
  const [creating, setCreating] = useState(false);
  const empty = data?.campaigns.length === 0;

  return (
    <div className="mx-auto max-w-5xl px-4 pt-5 pb-12 md:px-6 md:pt-7">
      <div className="mb-4 flex items-center justify-between gap-4 md:mb-6">
        <h1 className="text-2xl font-semibold text-ink">{empty ? "Prima campanie" : "Campanii"}</h1>
        {!empty && (
          <Button onClick={() => setCreating(true)} className="h-11 md:h-10">
            Campanie nouă
          </Button>
        )}
      </div>
      <ErrorBox error={error} />

      {fetching && !data && (
        <div role="status" aria-label="Se încarcă campaniile" className="animate-pulse space-y-10">
          {[0, 1].map((i) => (
            <div key={i} className="grid gap-4 md:grid-cols-2 md:gap-8">
              <Faces />
              <div className="h-5 w-56 rounded bg-wash" />
            </div>
          ))}
        </div>
      )}

      {empty && (
        <div className="max-w-2xl">
          <p className="mb-6 text-sm text-muted">Scrieți brief-ul cu cuvintele voastre. Primiți influencerii ordonați după potrivire, cu motivul și clipurile din spatele fiecărui loc.</p>
          <BriefForm />
        </div>
      )}

      <ul className="divide-y divide-line">
        {data?.campaigns.map((c) => (
          <CampaignItem key={c.id} c={c} />
        ))}
      </ul>

      {!empty && (
        <Modal open={creating} onClose={() => setCreating(false)} title="Campanie nouă">
          <BriefForm />
        </Modal>
      )}
    </div>
  );
}

function Faces({ people }: { people?: { handle: string; displayName?: string | null }[] }) {
  return (
    <span className="grid grid-cols-4 gap-1.5 md:gap-2">
      {Array.from({ length: TEAM_SIZE }, (_, i) => {
        const p = people?.[i];
        return p ? <CreatorPhoto key={p.handle} handle={p.handle} name={p.displayName} eager className="rounded-lg" /> : <span key={i} className="aspect-square rounded-lg bg-wash" />;
      })}
    </span>
  );
}

function CampaignItem({ c }: { c: CampaignsQuery["campaigns"][number] }) {
  // aceeași interogare ca pe pagina campaniei, deci pagina se deschide apoi din cache
  const [{ data }] = useQuery({ query: CampaignDetailDocument, variables: { id: c.id } });
  const d = data?.campaign;
  const excluded = d?.scores.filter(isExcluded).length ?? 0;
  return (
    <li className="py-6 first:pt-2">
      <Link href={`/campaigns/${c.id}`} className="group grid gap-3 md:grid-cols-2 md:items-center md:gap-8">
        <Faces people={d?.team?.members.map((m) => m.influencer)} />
        <span className="min-w-0">
          <span className="block text-lg font-semibold text-ink group-hover:underline">{c.name}</span>
          <span className="mt-1 line-clamp-2 block text-sm text-muted">{c.brief}</span>
          <span className="mt-2 block text-sm text-ink">
            {!c.active && <span className="text-check">Inactivă. </span>}
            {c.status === "ANALYZING" ? "În analiză: citesc brief-ul și compar creatorii…" : c.status === "FAILED" ? <span className="text-flag">Analiza nu s-a terminat. Deschide campania ca s-o reiei.</span> : d ? (d.scores.length ? `${count(d.scores.length, "cont comparat", "conturi comparate")}${excluded ? `, ${excluded} ${excluded === 1 ? "exclus" : "excluse"} de brief` : ""}` : "Fără scoruri încă") : "Se calculează"}
          </span>
        </span>
      </Link>
      <div className="mt-1 flex gap-5 text-sm md:grid md:grid-cols-2 md:gap-8">
        <span className="flex gap-5 md:col-start-2">
          <Link href={`/campaigns/${c.id}/graf`} className="flex h-11 items-center font-medium text-cobalt hover:underline md:h-8">
            Vezi graful
          </Link>
          <span className="flex h-11 items-center text-muted md:h-8">Creată pe {fmtDate(c.createdAt)}</span>
        </span>
      </div>
    </li>
  );
}
