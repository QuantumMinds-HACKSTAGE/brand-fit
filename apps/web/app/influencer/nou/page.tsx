"use client";

// „Adaugă influencer”, pagină separată: contul intră în graf și primește verificarea de fond (06).

import Link from "next/link";
import { AddInfluencerForm } from "@/components/influencers/AddInfluencerForm";

export default function Page() {
  return (
    <div className="mx-auto max-w-[1200px] space-y-6 p-6 lg:p-8">
      <header>
        <Link href="/" className="text-sm text-muted hover:text-ink">
          ← Influenceri
        </Link>
        <h1 className="mt-2 text-4xl font-semibold tracking-tight text-ink">Adaugă influencer</h1>
        <p className="mt-1 text-sm text-muted">Contul apare imediat în graf și primește o verificare de fond, separat de campanii.</p>
      </header>
      <AddInfluencerForm />
    </div>
  );
}
