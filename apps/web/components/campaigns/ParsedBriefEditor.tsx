"use client";

import { LAMBDA_BY_SENSITIVITY, ParsedBrief, type Sensitivity } from "@brand-fit/shared";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CloseIcon } from "@/components/icons";
import { Button } from "../ui";

export interface CriterionOption {
  id: string;
  name: string;
  isRisk: boolean;
  source?: string;
}

const SENSITIVITY_LABEL: Record<Sensitivity, string> = { mica: "puțin", medie: "mediu", mare: "mult" };

const input = "h-11 w-full min-w-0 rounded-lg bg-wash px-3 text-base text-ink placeholder:text-muted md:h-10 md:text-sm";

const Field = ({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) => (
  <label className={`block ${className}`}>
    <span className="mb-1 block text-sm text-muted">{label}</span>
    {children}
  </label>
);

const Range = ({ label, value, min, onChange }: { label: string; value: number; min: number; onChange: (v: number) => void }) => (
  <label className="flex min-h-11 flex-1 items-center gap-3 text-sm text-muted md:min-h-0">
    {label}
    <input type="range" min={min} max={1} step={0.1} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-8 min-w-0 flex-1 accent-cobalt md:max-w-40" />
    <span className="w-6 text-ink tabular-nums">{value.toFixed(1)}</span>
  </label>
);

const Remove = ({ onClick }: { onClick: () => void }) => (
  <button type="button" onClick={onClick} aria-label="Șterge" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-wash hover:text-ink md:h-10 md:w-10">
    <CloseIcon width={18} height={18} />
  </button>
);

const Add = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className="h-11 text-sm font-medium text-cobalt hover:underline">
    {children}
  </button>
);

/**
 * Ce a înțeles modelul din brief, corectabil de om înainte de scorare (updateCampaignParsed).
 * Validat cu aceeași schemă zod ca în API.
 */
export function ParsedBriefEditor({ parsed, criteria, saving, onSave }: { parsed: unknown; criteria: CriterionOption[]; saving?: boolean; onSave: (parsed: ParsedBrief) => Promise<unknown> }) {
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
    <div className="space-y-8">
      {mode === "json" || !draft ? (
        <textarea aria-label="Brief-ul ca JSON" value={raw} onChange={(e) => setRaw(e.target.value)} rows={20} spellCheck={false} className="w-full rounded-lg bg-wash p-3 font-mono text-base text-ink md:text-xs" />
      ) : (
        <>
          <section>
            <h3 className="mb-3 text-base font-semibold text-ink">Ce căutați</h3>
            <ul className="space-y-5">
              {draft.required.map((r, i) => (
                <li key={i} className="space-y-2">
                  <div className="flex flex-wrap gap-2 md:flex-nowrap">
                    <select aria-label="Criteriu" className={`${input} basis-[calc(100%-3.25rem)] md:basis-52`} value={r.criterion_id} onChange={(e) => update((d) => void (d.required[i].criterion_id = e.target.value))}>
                      {criteria.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <span className="md:order-last">
                      <Remove onClick={() => update((d) => void d.required.splice(i, 1))} />
                    </span>
                    <input aria-label="Ce se caută" className={`${input} md:flex-1`} value={r.desired} placeholder="ce se caută" onChange={(e) => update((d) => void (d.required[i].desired = e.target.value))} />
                  </div>
                  <Range label="Cât contează" min={0.2} value={r.weight} onChange={(v) => update((d) => void (d.required[i].weight = v))} />
                </li>
              ))}
            </ul>
            <Add onClick={() => update((d) => void d.required.push({ criterion_id: criteria[0]?.id ?? "nisa_teme", desired: "", weight: 0.6 }))}>Adaugă o cerință</Add>
          </section>

          <section>
            <h3 className="text-base font-semibold text-ink">Ce excludeți</h3>
            <p className="mb-3 text-sm text-muted">Scrieți ce s-ar vedea sau auzi într-un clip. Fiecare condiție se caută la toți, iar ce nu se găsește înseamnă „negăsit”, nu „sigur”.</p>
            <ul className="space-y-5">
              {draft.excluded.map((x, i) => (
                <li key={i} className="space-y-2">
                  <div className="flex gap-2">
                    <input aria-label="Condiția exclusă" className={input} value={x.condition} placeholder="alcool sau pariuri" onChange={(e) => update((d) => void (d.excluded[i].condition = e.target.value))} />
                    <Remove onClick={() => update((d) => void d.excluded.splice(i, 1))} />
                  </div>
                  <div className="flex flex-col gap-x-6 gap-y-1 md:flex-row md:items-center">
                    <select aria-label="Cum se verifică" className={`${input} md:w-60`} value={x.criterion_id ?? ""} onChange={(e) => update((d) => void (d.excluded[i].criterion_id = e.target.value || null))}>
                      <option value="">se caută în clipuri</option>
                      {riskCriteria.map((c) => (
                        <option key={c.id} value={c.id}>
                          din cifre: {c.name}
                        </option>
                      ))}
                      {x.criterion_id && !riskCriteria.some((c) => c.id === x.criterion_id) && <option value={x.criterion_id}>{name(x.criterion_id)} (nepermis)</option>}
                    </select>
                    <Range label="Cât de grav e" min={0} value={x.severity} onChange={(v) => update((d) => void (d.excluded[i].severity = v))} />
                    <label className="flex min-h-11 items-center gap-2.5 text-sm text-ink" title="O potrivire recentă pune scorul pe 0">
                      <input type="checkbox" checked={x.hard} onChange={(e) => update((d) => void (d.excluded[i].hard = e.target.checked))} className="h-4.5 w-4.5 accent-ink" />
                      scoate din clasament
                    </label>
                  </div>
                </li>
              ))}
            </ul>
            <Add onClick={() => update((d) => void d.excluded.push({ criterion_id: null, condition: "", severity: 0.8, hard: false }))}>Adaugă o excludere</Add>
            <p className="text-sm text-muted">Condițiile despre convingeri se reformulează. Cele despre orientare, sănătate, etnie sau vârstă se refuză.</p>
          </section>

          <section>
            <h3 className="mb-3 text-base font-semibold text-ink">Brand și public</h3>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Field label="Brand" className="col-span-2">
                <input className={input} value={draft.brand ?? ""} onChange={(e) => update((d) => void (d.brand = e.target.value || null))} />
              </Field>
              <Field label="Vârsta publicului">
                <input className={input} value={draft.audience?.age_range ?? ""} onChange={(e) => update((d) => void (d.audience = { ...(d.audience ?? {}), age_range: e.target.value || null }))} />
              </Field>
              <Field label="Limba">
                <input className={input} value={draft.audience?.language ?? ""} onChange={(e) => update((d) => void (d.audience = { ...(d.audience ?? {}), language: e.target.value || null }))} />
              </Field>
              <Field label="Cât contează cu cine apare un creator" className="col-span-2 md:col-span-4">
                <select
                  className={`${input} md:w-60`}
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
                      {SENSITIVITY_LABEL[s]} ({LAMBDA_BY_SENSITIVITY[s]})
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </section>
        </>
      )}

      {(jsonError || (result && !result.success)) && (
        <p className="text-sm text-flag">
          {jsonError ? `JSON invalid: ${jsonError}` : result && !result.success && result.error.issues.map((i) => `${i.path.join(".") || "(rădăcină)"}: ${i.message}`).join("; ")}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
        <Button onClick={() => draft && onSave(draft)} disabled={!draft || !dirty} loading={saving} className="h-11 flex-1 px-6 md:flex-none">
          Salvează și recalculează
        </Button>
        {dirty && (
          <Button variant="secondary" onClick={() => setRaw(initial)} className="h-11">
            Renunță
          </Button>
        )}
        <button type="button" onClick={() => setMode(mode === "form" ? "json" : "form")} disabled={mode === "json" && !draft} className="h-11 px-3 text-sm text-muted hover:text-ink disabled:opacity-50 md:ml-auto">
          {mode === "form" ? "Editează ca JSON" : "Înapoi la formular"}
        </button>
      </div>
    </div>
  );
}
