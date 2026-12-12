"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation } from "urql";
import { CreateCampaignDocument } from "@/gql/graphql";
import { Button, ErrorBox } from "../ui";

const EXAMPLE = {
  name: "Lansare piesă Global Records",
  brief:
    "Lansăm o piesă nouă pentru 16–24 de ani și căutăm creatori de lifestyle, dans și muzică, cu ton energic și umor. Evităm creatorii asociați cu pariuri sau alcool și pe cei care au promovat Red Bull în ultimele 90 de zile. Excludem conturile cu engagement suspect.",
};

/** Brief nou: textul liber e parsat de LLM în ParsedBrief (mutația createCampaign), apoi omul îl poate corecta. */
export function BriefForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [brief, setBrief] = useState("");
  const [state, create] = useMutation(CreateCampaignDocument);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await create({ name: name.trim(), brief: brief.trim() });
    if (res.data) router.push(`/campaigns/${res.data.createCampaign.id}`);
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div>
        <label htmlFor="c-name" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
          Nume
        </label>
        <input
          id="c-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          placeholder="de exemplu: Lansare băutură energizantă iarnă"
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
      </div>
      <div>
        <label htmlFor="c-brief" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
          Brief
        </label>
        <textarea
          id="c-brief"
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          required
          rows={7}
          placeholder="Brandul, publicul, ce fel de creatori căutați și ce nu acceptați, în cuvintele voastre: concurenți, alcool, pariuri, fast-food… Fiecare excludere se caută în clipurile influencerilor."
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm leading-relaxed"
        />
      </div>
      <ErrorBox error={state.error} />
      <div className="flex items-center gap-2">
        <Button type="submit" loading={state.fetching} disabled={!name.trim() || !brief.trim()}>
          {state.fetching ? "Se parsează brief-ul…" : "Creează și parsează"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setName(EXAMPLE.name);
            setBrief(EXAMPLE.brief);
          }}
        >
          Completează un exemplu
        </Button>
      </div>
    </form>
  );
}
