"use client";

import Link from "next/link";
import { useQuery } from "urql";
import { CampaignsDocument } from "@/gql/graphql";
import { BriefForm } from "@/components/campaigns/BriefForm";
import { Card, ErrorBox, Loading, Pill } from "@/components/ui";
import { fmtDate } from "@/lib/format";

export default function CampaignsPage() {
  const [{ data, fetching, error }] = useQuery({ query: CampaignsDocument });

  return (
    <div className="mx-auto grid max-w-6xl gap-6 p-6 lg:grid-cols-[minmax(0,1fr)_420px]">
      <div className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Campanii</h1>
        <ErrorBox error={error} />
        {fetching && !data && <Loading />}
        <ul className="space-y-2">
          {data?.campaigns.map((c) => (
            <li key={c.id}>
              <Link href={`/campaigns/${c.id}`} className="block rounded-xl border border-slate-200 bg-white px-4 py-3 transition hover:border-slate-300 hover:shadow-sm">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-slate-900">{c.name}</span>
                  <Pill tone={c.active ? "emerald" : "slate"}>{c.active ? "activă" : "inactivă"}</Pill>
                  <span className="ml-auto text-xs text-slate-400">
                    λ {c.lambda.toFixed(1)} · {fmtDate(c.createdAt)}
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 text-sm text-slate-600">{c.brief}</p>
              </Link>
            </li>
          ))}
          {data && !data.campaigns.length && <li className="text-sm text-slate-500">Nicio campanie încă.</li>}
        </ul>
      </div>
      <Card title="Brief nou" className="self-start">
        <BriefForm />
      </Card>
    </div>
  );
}
