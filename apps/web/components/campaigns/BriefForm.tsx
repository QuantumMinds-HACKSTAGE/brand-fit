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

// 16px pe telefon: sub atât, Safari mărește pagina la focus
const field = "w-full rounded-xl bg-wash px-4 text-base text-ink placeholder:text-muted md:text-sm";

/**
 * Brief nou: textul liber e împărțit de model în cerințe și excluderi (createCampaign), apoi omul îl poate corecta.
 * Serverul răspunde imediat și analizează în fundal; pagina campaniei arată progresul.
 */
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
    <form onSubmit={submit} className="space-y-5">
      <div>
        <label htmlFor="c-name" className="mb-1.5 block text-sm font-medium text-ink">
          Nume
        </label>
        <input id="c-name" value={name} onChange={(e) => setName(e.target.value)} required placeholder="Lansare băutură energizantă, iarnă" className={`${field} h-12 md:h-11`} />
      </div>
      <div>
        <label htmlFor="c-brief" className="block text-sm font-medium text-ink">
          Brief
        </label>
        <p className="mb-1.5 text-sm text-muted">Brandul, publicul, ce creatori căutați și ce nu acceptați. Fiecare lucru exclus se caută în clipurile tuturor.</p>
        <textarea
          id="c-brief"
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          required
          rows={8}
          placeholder="Căutăm creatori de lifestyle, cu umor. Evităm alcoolul, pariurile și conturile care promovează concurenți…"
          className={`${field} py-3 leading-relaxed`}
        />
      </div>
      <ErrorBox error={state.error} />
      <div className="flex flex-col gap-2 md:flex-row-reverse md:justify-end">
        <button
          type="button"
          onClick={() => {
            setName(EXAMPLE.name);
            setBrief(EXAMPLE.brief);
          }}
          className="h-11 px-4 text-sm font-medium text-cobalt hover:underline"
        >
          Pune un exemplu
        </button>
        <Button type="submit" loading={state.fetching} disabled={!name.trim() || !brief.trim()} className="h-12 md:h-11 md:px-6">
          {state.fetching ? "Se creează…" : "Creează campania"}
        </Button>
      </div>
    </form>
  );
}
