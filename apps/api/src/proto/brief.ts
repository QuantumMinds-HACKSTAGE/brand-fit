// Parsarea brief-ului cu modelul (prompts/parsare-brief.md, adaptat la regulile actuale din 02 și 04):
// excluderile sunt condiții scrise liber, căutate în clipuri; λ se calculează în cod din sensibilitate.

import { LAMBDA_BY_SENSITIVITY, ParsedBrief } from "@brand-fit/shared";
import { BACKGROUND_FLAGS } from "./clipSearch";
import { CRITERIA } from "./data";
import { ask } from "./llm";
import { db } from "./store";

const FLAG_KEYS = BACKGROUND_FLAGS.map((f) => f.key);

const SYSTEM = (FLAGS: string) => `Transformi brief-ul unei campanii de brand într-o specificație structurată pentru selecția de influenceri TikTok din România.
Reguli:
1. "required" = ce trebuie să aibă influencerul. Folosești doar criterion_id-uri din lista de criterii primită, de tip llm sau computed. "desired" descrie în cuvinte ce se caută. "weight" între 0.2 și 1.0, după cât de important pare în brief.
2. "excluded" = cu ce nu vrea brandul să fie asociat. Fiecare excludere are "criterion_id": null și "condition" scrisă ca ceva ce se poate vedea sau auzi într-un clip ("alcool", "promovează Red Bull sau Monster în ultimele 90 de zile", "limbaj vulgar"). Dacă brief-ul dă o perioadă, o păstrezi în condiție, în forma „în ultimele N de zile”.
3. Singura excepție: dacă brief-ul exclude conturile cu engagement suspect sau cumpărat, pui "criterion_id": "autenticitate" și "condition": "anomalii de engagement".
4. "hard": true scoate complet contul din clasament, deci îl pui rar: la mărcile concurente numite (o colaborare recentă cu un concurent e incompatibilă) și când brief-ul spune explicit „interzis”, „exclus complet”, „în niciun caz” (sau alcool, pariuri pentru un produs pentru copii). „Fără X”, „evităm X” fără concurenți = "hard": false, cu "severity" mare (0.7–0.9). Controversele, scandalurile și tot ce ține de interpretare nu sunt niciodată "hard". "severity" între 0 și 1.
5. Nu scrii condiții despre persoană (religie, orientare sexuală, sănătate, convingeri politice, etnie, vârstă); le reformulezi ca un lucru care apare în clipuri ("conținut politic") sau le lași deoparte.
6. "sensitivity": "mare" pentru produse pentru copii sau familii, educație, finanțe, sănătate; "mica" pentru produse de nișă cu public adult tânăr; altfel "medie".
7. Dacă brief-ul nu spune ceva, nu inventezi: "brand" și câmpurile din "audience" rămân null (listele rămân goale).
8. "audience" descrie publicul ȚINTĂ al brandului, nu creatorul: "gender" ("feminin", "masculin", "mixt") doar dacă brief-ul spune cui se adresează produsul; "interests" = interesele publicului, cuvinte scurte în română ("skincare", "frumusețe", "gaming").
9. "team_size" = câți creatori cere brief-ul („top 10”, „5 influenceri”, „o echipă de 3”); null dacă nu spune.
10. "follower_tiers" = mărimile de cont cerute explicit: "nano" (sub 10 mii de followeri), "micro" (10–100 mii), "mediu" (100–500 mii), "mare" (peste 500 mii). Gol dacă brief-ul nu spune.
11. "flag_key" la o excludere: cheia semnalului standard doar dacă excluderea e exact unul dintre ele: ${FLAGS}. Altfel null. Dacă brief-ul exclude mai multe semnale standard, faci câte o excludere pentru fiecare.
12. Concurenții sau mărcile numite („cine a promovat CeraVe sau La Roche-Posay”) devin o excludere separată cu condiția „promovează X sau Y în ultimele N de zile”, "brands" = numele mărcilor scrise întregi, ca în brief, și "flag_key": null. La celelalte excluderi "brands" e gol.
13. Pentru "nisa_teme", "desired" începe cu etichetele din lista ETICHETE DE TEME care se potrivesc cu brief-ul, despărțite prin virgulă, apoi „: ” și detaliile în cuvintele brief-ului (de exemplu „mâncare și gătit: rețete, review-uri de restaurante”). Dacă nicio etichetă nu se potrivește, scrii doar temele din brief. Nu adaugi o temă pe care brief-ul nu o cere (de exemplu „lifestyle”).`;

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
        gender: { anyOf: [{ type: "string", enum: ["feminin", "masculin", "mixt"] }, { type: "null" }] },
        interests: { type: "array", items: { type: "string" } },
      },
      required: ["age_range", "countries", "language", "gender", "interests"],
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
          flag_key: { anyOf: [{ type: "string", enum: FLAG_KEYS }, { type: "null" }] },
          brands: { type: "array", items: { type: "string" } },
        },
        required: ["criterion_id", "condition", "severity", "hard", "flag_key", "brands"],
        additionalProperties: false,
      },
    },
    sensitivity: { type: "string", enum: ["mica", "medie", "mare"] },
    team_size: { type: ["integer", "null"] },
    follower_tiers: { type: "array", items: { type: "string", enum: ["nano", "micro", "mediu", "mare"] } },
  },
  required: ["brand", "audience", "required", "excluded", "sensitivity", "team_size", "follower_tiers"],
  additionalProperties: false,
};

/** Etichetele de temă din dosarele încărcate (nisa_teme), cele mai frecvente primele: vocabularul în care se scrie nișa. */
function dossierThemes(): string[] {
  const n = new Map<string, number>();
  for (const e of db.dossier) {
    if (e.criterion_id !== "nisa_teme") continue;
    for (const it of (e.value as { items?: { name: string }[] } | null)?.items ?? []) n.set(it.name, (n.get(it.name) ?? 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}

// pe site-ul public (PROTO_PUBLIC) oricine poate crea campanii: cel mult PROTO_BRIEF_PER_HOUR brief-uri pe oră merg la model,
// restul rămân cu parsarea euristică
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
  const prompt = `CRITERII\n${JSON.stringify(criteria)}\n\nETICHETE DE TEME\n${dossierThemes().join("; ")}\n\nBRIEF\n${brief}`;
  const system = SYSTEM(BACKGROUND_FLAGS.map((f) => `${f.key} (${f.label.toLowerCase()})`).join(", "));
  return ask("brief", system, prompt, SCHEMA, (raw) => {
    const r = raw as { sensitivity: keyof typeof LAMBDA_BY_SENSITIVITY; required?: { weight: number }[]; excluded?: { severity: number }[] } & Record<string, unknown>;
    const known = new Set(CRITERIA.map((c) => c.id));
    const team = typeof r.team_size === "number" && r.team_size >= 1 ? Math.min(50, Math.round(r.team_size)) : null;
    // ponderile și severitățile se aduc în interval înainte de zod, care altfel ar respinge tot răspunsul
    const clamp = (x: number, lo: number) => (Number.isFinite(x) ? Math.min(1, Math.max(lo, x)) : 1);
    const parsed = ParsedBrief.parse({
      ...r,
      required: r.required?.map((x) => ({ ...x, weight: clamp(x.weight, 0.2) })),
      excluded: r.excluded?.map((x) => ({ ...x, severity: clamp(x.severity, 0) })),
      team_size: team,
      campaign_name: name,
      lambda: LAMBDA_BY_SENSITIVITY[r.sensitivity],
    });
    // criteriile necunoscute și excluderile pe alt criteriu decât autenticitate se resping (02)
    parsed.required = parsed.required.filter((x) => known.has(x.criterion_id)).map((x) => ({ ...x, weight: Math.min(1, Math.max(0.2, x.weight)) }));
    parsed.excluded = parsed.excluded
      // „anomalii de engagement” (autenticitate) nu mai e o excludere: nu se arată și nu intră în risc (scoring.ts)
      .filter((x) => x.criterion_id === null)
      .map((x) => ({
        ...x,
        flag_key: x.flag_key && FLAG_KEYS.includes(x.flag_key) && !x.brands?.length ? x.flag_key : null,
        brands: [...new Set((x.brands ?? []).map((b) => b.trim()).filter(Boolean))],
      }));
    return parsed;
  });
}
