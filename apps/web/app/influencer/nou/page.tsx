"use client";

// „Adaugă influencer”, pagină separată: contul intră în graf și primește verificarea de fond (06).

import Link from "next/link";
import { ArrowIcon } from "@/components/icons";
import { AddInfluencerForm } from "@/components/influencers/AddInfluencerForm";

export default function Page() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6 md:px-6 md:py-8">
      <header className="mb-6 md:mb-8">
        <Link href="/" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted hover:text-ink md:min-h-0">
          <ArrowIcon width={18} height={18} className="rotate-180" /> Influenceri
        </Link>
        <h1 className="mt-1 text-2xl font-semibold text-ink md:mt-2 md:text-[32px] md:leading-tight">Adaugă influencer</h1>
        <p className="mt-1 text-sm text-muted">Contul apare imediat în graf și primește o verificare de fond, separat de campanii.</p>
      </header>
      <AddInfluencerForm />
    </div>
  );
}
