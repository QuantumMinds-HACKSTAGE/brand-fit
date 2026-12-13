// Parsarea brief-ului cu modelul (prompts/parsare-brief.md, adaptat la regulile actuale din 02 și 04):
// excluderile sunt condiții scrise liber, căutate în clipuri; λ se calculează în cod din sensibilitate.

import { LAMBDA_BY_SENSITIVITY, ParsedBrief } from "@brand-fit/shared";
import { CRITERIA } from "./data";
import { ask } from "./llm";
import { THEMES, dossierThemes } from "./themes";

const SYSTEM = `Transformi brief-ul unei campanii de brand într-o specificație structurată pentru selecția de influenceri TikTok din România.
Reguli:
1. "required" = ce trebuie să aibă influencerul. Folosești doar criterion_id-uri din lista de criterii primită, de tip llm sau computed. "desired" descrie în cuvinte ce se caută. "weight" între 0.2 și 1.0, după cât de important pare în brief.
2. "excluded" = cu ce nu vrea brandul să fie asociat. Fiecare excludere are "criterion_id": null și "condition" scrisă ca ceva ce se poate vedea sau auzi într-un clip ("alcool sau pariuri", "promovează Red Bull sau Monster în ultimele 90 de zile", "limbaj vulgar"). Dacă brief-ul dă o perioadă, o păstrezi în condiție, în forma „în ultimele N de zile”.
3. Singura excepție: dacă brief-ul exclude conturile cu engagement suspect sau cumpărat, pui "criterion_id": "autenticitate" și "condition": "anomalii de engagement".
4. "hard": true doar când brief-ul spune explicit că e interzis (concurenți, alcool pentru un produs de familie). "severity" între 0 și 1.
5. Nu scrii condiții despre persoană (religie, orientare sexuală, sănătate, convingeri politice, etnie, vârstă); le reformulezi ca un lucru care apare în clipuri ("conținut politic") sau le lași deoparte.
6. "sensitivity": "mare" pentru produse pentru copii sau familii, educație, finanțe, sănătate; "mica" pentru produse de nișă cu public adult tânăr; altfel "medie".
7. Dacă brief-ul nu spune ceva, nu inventezi: "brand" și câmpurile din "audience" rămân null.
8. Pentru "nisa_teme", "desired" începe cu etichetele din lista ETICHETE DE TEME care se potrivesc cu brief-ul, despărțite prin virgulă, apoi „: ” și detaliile în cuvintele brief-ului (de exemplu „mâncare și gătit: rețete, review-uri de restaurante”). Dacă nicio etichetă nu se potrivește, scrii doar temele din brief. Nu adaugi o temă pe care brief-ul nu o cere (de exemplu „lifestyle”).`;

const SCHEMA = {
  type: "object",
  properties: {
    brand: { type: ["string", "null"] },
    audience: {
      type: "object",
      properties: {
        age_range: { type: ["string", "null"] },
        countries: { type: "array", items: { type: "string" } },
        language: { type: ["string", "null"] },
      },
      required: ["age_range", "countries", "language"],
      additionalProperties: false,
    },
    required: {
      type: "array",
      items: {
        type: "object",
        properties: { criterion_id: { type: "string" }, desired: { type: "string" }, weight: { type: "number" } },
        required: ["criterion_id", "desired", "weight"],
        additionalProperties: false,
      },
    },
    excluded: {
      type: "array",
      items: {
        type: "object",
        properties: {
          criterion_id: { type: ["string", "null"] },
          condition: { type: "string" },
          severity: { type: "number" },
          hard: { type: "boolean" },
        },
        required: ["criterion_id", "condition", "severity", "hard"],
        additionalProperties: false,
      },
    },
    sensitivity: { type: "string", enum: ["mica", "medie", "mare"] },
  },
  required: ["brand", "audience", "required", "excluded", "sensitivity"],
  additionalProperties: false,
};

// pe site-ul public (PROTO_PUBLIC) oricine poate crea campanii: cel mult PROTO_BRIEF_PER_HOUR brief-uri pe oră merg la model,
// restul primesc parsarea euristică (createCampaign)
const PER_HOUR = Number(process.env.PROTO_BRIEF_PER_HOUR ?? 30);
const recent: number[] = [];

export async function parseBrief(name: string, brief: string): Promise<ParsedBrief> {
  if (process.env.PROTO_PUBLIC) {
    const now = Date.now();
    while (recent.length && now - recent[0] > 3_600_000) recent.shift();
    if (recent.length >= PER_HOUR) throw new Error(`Limita de ${PER_HOUR} brief-uri pe oră citite cu modelul a fost atinsă.`);
    recent.push(now);
  }
  const criteria = CRITERIA.map((c) => ({ id: c.id, name: c.name, source: c.source, is_risk: c.is_risk }));
  const labels = [...new Set([...THEMES.map((t) => t.label), ...dossierThemes()])];
  const prompt = `CRITERII\n${JSON.stringify(criteria)}\n\nETICHETE DE TEME\n${labels.join("; ")}\n\nBRIEF\n${brief}`;
  return ask("brief", SYSTEM, prompt, SCHEMA, (raw) => {
    const r = raw as { sensitivity: keyof typeof LAMBDA_BY_SENSITIVITY; required?: { weight: number }[]; excluded?: { severity: number }[] } & Record<string, unknown>;
    const known = new Set(CRITERIA.map((c) => c.id));
    // ponderile și severitățile se aduc în interval înainte de zod, care altfel ar respinge tot răspunsul
    const clamp = (x: number, lo: number) => (Number.isFinite(x) ? Math.min(1, Math.max(lo, x)) : 1);
    const parsed = ParsedBrief.parse({
      ...r,
      required: r.required?.map((x) => ({ ...x, weight: clamp(x.weight, 0.2) })),
      excluded: r.excluded?.map((x) => ({ ...x, severity: clamp(x.severity, 0) })),
      campaign_name: name,
      lambda: LAMBDA_BY_SENSITIVITY[r.sensitivity],
    });
    // criteriile necunoscute și excluderile pe alt criteriu decât autenticitate se resping (02)
    parsed.required = parsed.required.filter((x) => known.has(x.criterion_id));
    parsed.excluded = parsed.excluded.filter((x) => x.criterion_id === null || x.criterion_id === "autenticitate");
    return parsed;
  });
}
