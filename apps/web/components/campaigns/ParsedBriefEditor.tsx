"use client";

import { LAMBDA_BY_SENSITIVITY, ParsedBrief, type Sensitivity } from "@brand-fit/shared";
import { useEffect, useMemo, useState } from "react";
import { Button, Hint, Pill } from "../ui";

interface CriterionOption {
  id: string;
  name: string;
  isRisk: boolean;
  source?: string;
}

const SENSITIVITY_LABEL: Record<Sensitivity, string> = { mica: "mică", medie: "medie", mare: "mare" };

const input = "w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-sm";

/**
 * Brief-ul parsat de LLM, editabil de om înainte de scorare (updateCampaignParsed).
 * Validat cu aceeași schemă zod ca în API.
 */
export function ParsedBriefEditor({
  parsed,
  criteria,
  saving,
  onSave,
}: {
  parsed: unknown;
  criteria: CriterionOption[];
  saving?: boolean;
  onSave: (parsed: ParsedBrief) => Promise<unknown>;
}) {
  const initial = useMemo(() => JSON.stringify(parsed, null, 2), [parsed]);
  const [raw, setRaw] = useState(initial);
  const [mode, setMode] = useState<"form" | "json">(ParsedBrief.safeParse(parsed).success ? "form" : "json");
  useEffect(() => setRaw(initial), [initial]);

  let json: unknown = null;
  let jsonError: string | null = null;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    jsonError = (e as Error).message;
  }
  const result = jsonError ? null : ParsedBrief.safeParse(json);
  const draft = result?.success ? result.data : null;
  const dirty = raw.trim() !== initial.trim();
  const update = (fn: (d: ParsedBrief) => void) => {
    if (!draft) return;
    const next = structuredClone(draft);
    fn(next);
    setRaw(JSON.stringify(next, null, 2));
  };
  const name = (id: string) => criteria.find((c) => c.id === id)?.name ?? id;
  // singurul criteriu permis în excluded: unul calculat, cu is_risk (azi doar „autenticitate”); restul se caută în clipuri (02)
  const riskCriteria = criteria.filter((c) => c.isRisk && c.source !== "LLM");

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1 text-xs">
        {(["form", "json"] as const).map((m) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            disabled={m === "form" && !draft}
            className={`rounded-md px-2 py-1 font-medium ${mode === m ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100 disabled:text-slate-300"}`}
          >
            {m === "form" ? "Formular" : "JSON"}
          </button>
        ))}
        {dirty && <Pill tone="amber">modificări nesalvate</Pill>}
      </div>

      {mode === "json" || !draft ? (
        <textarea value={raw} onChange={(e) => setRaw(e.target.value)} rows={18} spellCheck={false} className="w-full rounded-lg border border-slate-300 p-3 font-mono text-xs" />
      ) : (
        <div className="space-y-4 text-sm">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <label className="col-span-2 space-y-1">
              <span className="text-xs text-slate-500">Brand</span>
              <input className={input} value={draft.brand ?? ""} onChange={(e) => update((d) => void (d.brand = e.target.value || null))} />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-slate-500">Vârstă public</span>
              <input
                className={input}
                value={draft.audience?.age_range ?? ""}
                onChange={(e) => update((d) => void (d.audience = { ...(d.audience ?? {}), age_range: e.target.value || null }))}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-slate-500">Limbă</span>
              <input
                className={input}
                value={draft.audience?.language ?? ""}
                onChange={(e) => update((d) => void (d.audience = { ...(d.audience ?? {}), language: e.target.value || null }))}
              />
            </label>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1">
              <span className="text-xs text-slate-500">Sensibilitate</span>
              <select
                className={input}
                value={draft.sensitivity}
                onChange={(e) =>
                  update((d) => {
                    d.sensitivity = e.target.value as Sensitivity;
                    d.lambda = LAMBDA_BY_SENSITIVITY[d.sensitivity];
                  })
                }
              >
                {(Object.keys(SENSITIVITY_LABEL) as Sensitivity[]).map((s) => (
                  <option key={s} value={s}>
                    {SENSITIVITY_LABEL[s]} (λ {LAMBDA_BY_SENSITIVITY[s]})
                  </option>
                ))}
              </select>
            </label>
            <p className="pb-1 text-xs text-slate-500">λ = {draft.lambda} decide cât contează vecinii riscanți: scor × (1 − λ × penalizare).</p>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold uppercase tracking-wide text-slate-500">Cerut</legend>
            {draft.required.map((r, i) => (
              <div key={i} className="grid grid-cols-[10rem_1fr_7rem_auto] items-center gap-2">
                <select className={input} value={r.criterion_id} onChange={(e) => update((d) => void (d.required[i].criterion_id = e.target.value))}>
                  {criteria.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <input className={input} value={r.desired} placeholder="ce se caută" onChange={(e) => update((d) => void (d.required[i].desired = e.target.value))} />
                <label className="flex items-center gap-1 text-xs text-slate-500">
                  <input
                    type="range"
                    min={0.2}
                    max={1}
                    step={0.1}
                    value={r.weight}
                    onChange={(e) => update((d) => void (d.required[i].weight = Number(e.target.value)))}
                    className="w-16"
                  />
                  {r.weight.toFixed(1)}
                </label>
                <button onClick={() => update((d) => void d.required.splice(i, 1))} className="px-1 text-slate-400 hover:text-rose-600" aria-label="Șterge">
                  ✕
                </button>
              </div>
            ))}
            <Button variant="ghost" onClick={() => update((d) => void d.required.push({ criterion_id: criteria[0]?.id ?? "nisa_teme", desired: "", weight: 0.6 }))}>
              + criteriu cerut
            </Button>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Exclus
              <Hint text="Condițiile scrise de brand („alcool sau pariuri”, „promovează Pepsi în ultimele 90 de zile”). Fiecare se caută în clipurile tuturor influencerilor analizați; doar acest risc se propagă prin graf." />
            </legend>
            <div className="grid grid-cols-[1fr_11rem_7rem_auto_auto] gap-2 px-0.5 text-[11px] text-slate-400">
              <span>condiția, cum o scrie brandul</span>
              <span>verificată prin</span>
              <span>severitate</span>
              <span>hard</span>
              <span />
            </div>
            {draft.excluded.map((x, i) => (
              <div key={i} className="grid grid-cols-[1fr_11rem_7rem_auto_auto] items-center gap-2">
                <input
                  className={input}
                  value={x.condition}
                  placeholder="de exemplu: alcool sau pariuri"
                  onChange={(e) => update((d) => void (d.excluded[i].condition = e.target.value))}
                />
                <select
                  className={input}
                  value={x.criterion_id ?? ""}
                  onChange={(e) => update((d) => void (d.excluded[i].criterion_id = e.target.value || null))}
                >
                  <option value="">căutare în clipuri</option>
                  {riskCriteria.map((c) => (
                    <option key={c.id} value={c.id}>
                      scorul: {c.name}
                    </option>
                  ))}
                  {x.criterion_id && !riskCriteria.some((c) => c.id === x.criterion_id) && <option value={x.criterion_id}>{name(x.criterion_id)} (nepermis)</option>}
                </select>
                <label className="flex items-center gap-1 text-xs text-slate-500" title="Severitatea: cât de grav e pentru brand, 0–1">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.1}
                    value={x.severity}
                    onChange={(e) => update((d) => void (d.excluded[i].severity = Number(e.target.value)))}
                    className="w-16"
                  />
                  {x.severity.toFixed(1)}
                </label>
                <label className="flex items-center gap-1 text-xs text-slate-600" title="Excludere hard: o potrivire recentă pune scorul pe 0">
                  <input type="checkbox" checked={x.hard} onChange={(e) => update((d) => void (d.excluded[i].hard = e.target.checked))} />
                  hard
                </label>
                <button onClick={() => update((d) => void d.excluded.splice(i, 1))} className="px-1 text-slate-400 hover:text-rose-600" aria-label="Șterge">
                  ✕
                </button>
              </div>
            ))}
            <Button variant="ghost" onClick={() => update((d) => void d.excluded.push({ criterion_id: null, condition: "", severity: 0.8, hard: false }))}>
              + excludere
            </Button>
            <p className="text-xs text-slate-500">
              Fără potriviri, textul afișat e „Nu sunt informații despre „condiție” în n clipuri analizate”: negăsit, nu sigur. Condițiile despre convingeri se reformulează, iar cele despre orientare, sănătate, etnie sau vârstă se refuză.
            </p>
          </fieldset>
        </div>
      )}

      {(jsonError || (result && !result.success)) && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {jsonError
            ? `JSON invalid: ${jsonError}`
            : result && !result.success && result.error.issues.map((i) => `${i.path.join(".") || "(rădăcină)"}: ${i.message}`).join("; ")}
        </div>
      )}

      <div className="flex gap-2">
        <Button onClick={() => draft && onSave(draft)} disabled={!draft || !dirty} loading={saving}>
          Salvează corecturile
        </Button>
        {dirty && (
          <Button variant="ghost" onClick={() => setRaw(initial)}>
            Renunță
          </Button>
        )}
      </div>
    </div>
  );
}
