// Generează dosarele (criteriile LLM din 04) din clipurile reale, cu modelul prin `claude -p` (prompts/extragere-dosar.md,
// adaptat la loturi de clipuri). Scrie .data/dossiers.json, pe care serverul prototipului îl încarcă la pornire.
//
//   pnpm --filter @brand-fit/api proto:dossiers                       # cei 12 influenceri din demo
//   ALL=1 pnpm --filter @brand-fit/api proto:dossiers                 # toți influencerii
//   CLIPS=20 pnpm --filter @brand-fit/api proto:dossiers              # câte clipuri recente per influencer
//   ONLY=zb1r,selly pnpm --filter @brand-fit/api proto:dossiers       # doar conturile date
//
// Se poate rula de mai multe ori: răspunsurile modelului sunt în cache, iar dovezile se unesc fără dubluri.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { CRITERIA } from "../src/proto/data";
import { ask } from "../src/proto/llm";
import { DATA_DIR } from "../src/proto/paths";
import { db, videosOf, type DossierFact } from "../src/proto/store";

const DEMO = ["costeajean92", "giocondaferentari", "granded91", "zb1r", "dragosneacsa7", "radunittu", "scsiulia", "melekminca", "fabiansoare", "rares.lica", "evani.baby", "marius.mlly"];
const CLIPS = Number(process.env.CLIPS ?? 20);
const PER_CALL = 5;

const LLM_CRITERIA = CRITERIA.filter((c) => c.source === "llm");
const LIST_IDS = LLM_CRITERIA.filter((c) => c.type === "list").map((c) => c.id);

const SYSTEM = `Ești un analist care construiește profilul profesional al unui creator de conținut TikTok din România: despre ce face conținut, cum vorbește, ce formate folosește, ce branduri promovează, ce susține, ce muzică folosește, în ce limbă vorbește, cum reacționează audiența.

Primești câteva clipuri ale aceluiași creator: descrierea, transcrierea (poate lipsi sau poate avea greșeli de transcriere), textul scris pe clip, etichete și comentariile de top. Pentru fiecare clip întorci informațiile pe care clipul le arată, pe criterii.

Reguli:
1. Raportezi doar ce se vede sau se aude în clipul respectiv. Nu deduci și nu generalizezi.
2. Fiecare update are "quote": un fragment copiat exact din textul primit pentru acel clip (descriere, transcriere, text pe clip, comentarii), cel mult 200 de caractere. Fără quote, nu faci update.
3. "video_id" este id-ul clipului din care vine informația.
4. La criteriile de tip listă, "item" este elementul, scurt și normalizat, cu literă mică dacă nu e nume propriu: o temă ("fitness", "mașini", "umor"), un brand ("Red Bull", "Lidl"), o cauză, o piesă sau un artist, o limbă ("română", "engleză"). La criteriile de tip text, "item" este null, iar "summary" descrie trăsătura.
5. "evidence_type": "reclama_marcata" (#ad, #reclamă, parteneriat plătit, cod promoțional), "mentiune_explicita" (spus sau scris explicit), "frame" (doar în imagine), "ambiguu". La ezitare, tipul mai slab.
6. La colaborari_comerciale incluzi doar branduri promovate, recomandate sau marcate ca reclamă, nu orice brand pomenit în treacăt.
7. Nu deduci și nu raportezi atribute personale: religie, orientare sexuală, sănătate, convingeri politice, etnie, vârstă. Poți raporta că un clip conține subiecte politice, fără a atribui creatorului o opinie.
8. Nu identifici persoane după față.
9. "summary" este o propoziție în română, factuală, fără adjective de evaluare a persoanei.
10. Nu scrii criterii calculate (performanță, creștere, frecvență, autenticitate).`;

const SCHEMA = {
  type: "object",
  properties: {
    updates: {
      type: "array",
      items: {
        type: "object",
        properties: {
          video_id: { type: "string" },
          criterion_id: { type: "string", enum: LLM_CRITERIA.map((c) => c.id) },
          item: { type: ["string", "null"] },
          summary: { type: "string" },
          quote: { type: "string" },
          evidence_type: { type: "string", enum: ["reclama_marcata", "mentiune_explicita", "frame", "ambiguu"] },
        },
        required: ["video_id", "criterion_id", "item", "summary", "quote", "evidence_type"],
        additionalProperties: false,
      },
    },
  },
  required: ["updates"],
  additionalProperties: false,
};

const Diff = z.object({
  updates: z.array(
    z.object({
      video_id: z.string(),
      criterion_id: z.string(),
      item: z.string().nullable(),
      summary: z.string(),
      quote: z.string(),
      evidence_type: z.enum(["reclama_marcata", "mentiune_explicita", "frame", "ambiguu"]),
    }),
  ),
});

function clipBlock(videoId: string) {
  const v = db.videos.find((x) => x.id === videoId)!;
  const lines = [`--- video_id: ${v.id} · data: ${v.posted_at.slice(0, 10)} · ${v.metrics.views} vizualizări`, `descriere: ${v.caption || "(fără descriere)"}`];
  if (v.sound_title) lines.push(`sunet: ${v.sound_title}`);
  lines.push(`transcriere: ${v.transcript ? v.transcript.slice(0, 2500) : "(lipsă)"}`);
  for (const s of v.signals.filter((x) => !x.text.startsWith("transcript"))) lines.push(s.text);
  const comments = v.top_comments.slice(0, 5).map((c) => `„${c.text.slice(0, 150)}”`);
  if (comments.length) lines.push(`comentarii de top: ${comments.join(" | ")}`);
  return lines.join("\n");
}

async function dossierFor(influencerId: number): Promise<DossierFact[]> {
  const inf = db.influencers.find((i) => i.id === influencerId)!;
  // clipurile recente, întâi cele cu transcriere
  const vids = videosOf(influencerId)
    .slice(0, 60)
    .sort((a, b) => Number(!!b.transcript) - Number(!!a.transcript) || b.posted_at.localeCompare(a.posted_at))
    .slice(0, CLIPS);
  const batches: string[][] = [];
  for (let i = 0; i < vids.length; i += PER_CALL) batches.push(vids.slice(i, i + PER_CALL).map((v) => v.id));
  const criteria = LLM_CRITERIA.map((c) => ({ id: c.id, name: c.name, type: c.type, question: c.question }));
  const facts: DossierFact[] = [];
  await Promise.all(
    batches.map(async (batch) => {
      const prompt = `CREATOR: @${inf.handle}\n\nCRITERII\n${JSON.stringify(criteria)}\n\nCLIPURI\n${batch.map(clipBlock).join("\n\n")}\n\nÎntoarce updates pentru aceste clipuri.`;
      try {
        const r = await ask("dossier", SYSTEM, prompt, SCHEMA, (x) => Diff.parse(x));
        for (const u of r.updates) {
          if (!batch.includes(u.video_id) || !u.quote.trim()) continue; // merger.ts (05): fără citat sau alt clip → respins
          const isList = LIST_IDS.includes(u.criterion_id);
          if (isList && !u.item?.trim()) continue;
          facts.push({
            influencer_id: influencerId,
            video_id: u.video_id,
            criterion_id: u.criterion_id,
            item: isList ? u.item!.trim() : null,
            summary: u.summary.trim(),
            quote: u.quote.trim(),
            evidence_type: u.evidence_type,
          });
        }
      } catch (e) {
        console.error(`  @${inf.handle}: lot eșuat: ${(e as Error).message}`);
      }
    }),
  );
  console.log(`  @${inf.handle}: ${vids.length} clipuri, ${facts.length} dovezi`);
  return facts;
}

const file = join(DATA_DIR, "dossiers.json");
const existing: DossierFact[] = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
const only = process.env.ONLY?.split(",");
const targets = db.influencers.filter((i) => (only ? only.includes(i.handle) : process.env.ALL === "1" || DEMO.includes(i.handle)));
console.log(`Dosare pentru ${targets.length} influenceri, câte ${CLIPS} clipuri, ${PER_CALL} clipuri pe apel.`);
const started = Date.now();
const fresh = (await Promise.all(targets.map((t) => dossierFor(t.id)))).flat();
const key = (f: DossierFact) => `${f.influencer_id}|${f.video_id}|${f.criterion_id}|${f.item ?? ""}`;
const merged = new Map(existing.map((f) => [key(f), f]));
for (const f of fresh) merged.set(key(f), f);
writeFileSync(file, JSON.stringify([...merged.values()], null, 1));
console.log(`Gata în ${Math.round((Date.now() - started) / 1000)} s: ${merged.size} dovezi în ${file}`);
process.exit(0);
