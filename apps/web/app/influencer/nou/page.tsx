// „Adaugă influencer” e oprit temporar: pagina spune asta în loc să arate formularul (components/AddDisabled.tsx).

import Link from "next/link";
import { ADD_DISABLED_TEXT, ADD_DISABLED_TITLE } from "@/components/AddDisabled";
import { ArrowIcon } from "@/components/icons";

export default function Page() {
  return (
    <div className="mx-auto max-w-[640px] px-4 py-10 md:px-6 md:py-16">
      <Link href="/" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted hover:text-ink md:min-h-0">
        <ArrowIcon width={18} height={18} className="rotate-180" /> Influenceri
      </Link>
      <div role="alert" className="mt-4 rounded-2xl border border-line p-6">
        <h1 className="text-xl font-semibold text-ink">{ADD_DISABLED_TITLE}</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">{ADD_DISABLED_TEXT}</p>
        <Link href="/" className="mt-6 inline-flex min-h-11 items-center rounded-full bg-ink px-5 text-sm font-medium text-white hover:bg-ink/85">
          Înapoi la influenceri
        </Link>
      </div>
    </div>
  );
}
