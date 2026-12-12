// Presa: citește știrile din modulul news-ingestion (fișierele lui locale din news-ingestion/data) cu funcțiile
// modulului, ca gruparea pe știri și nota de ton să fie exact cele din interfața lui (news-ingestion/CLAUDE.md).
// Nota de ton e tonul cuvintelor, nu verdict și nu risc: nu intră în niciun scor (decizii.md).

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ArticleSignals } from "../../../../news-ingestion/src/schema.js";

// Modulul se încarcă la prima cerere, nu la pornire: fără `npm install` în news-ingestion/ cade doar pagina Presă, nu tot API-ul.
const news = async () => {
  const [config, paths, read, tone] = await Promise.all([
    import("../../../../news-ingestion/src/config.js"),
    import("../../../../news-ingestion/src/paths.js"),
    import("../../../../news-ingestion/src/read.js"),
    import("../../../../news-ingestion/src/signals/tone.js"),
  ]);
  return { ...config, ...paths, ...read, ...tone };
};

/** Tot depozitul, nu o fereastră: căutarea pe site-uri aduce și știri mai vechi (ca în interfața modulului). */
const ALL_TIME_DAYS = 36_500;

export interface PressCreatorData {
  id: string;
  handle: string;
  displayName: string;
  nameConfirmed: boolean;
  toneStatus: "SCORED" | "INSUFFICIENT" | "NONE";
  toneNote: number | null;
  stories: {
    id: string;
    title: string;
    excerpt: string;
    url: string;
    publishedAt: string;
    outlets: { id: string; name: string; tier: number }[];
    copies: number;
    isPrimarySubject: boolean;
    tone: "POSITIVE" | "NEGATIVE" | "MIXED" | "NEUTRAL" | null;
    toneScore: number | null;
    toneWords: string[];
    salience: number | null;
  }[];
}

async function signalsById(file: string): Promise<Map<string, ArticleSignals>> {
  const byId = new Map<string, ArticleSignals>();
  let text = "";
  try {
    text = await readFile(file, "utf8");
  } catch {
    return byId; // `npm run signals` nu a rulat încă
  }
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      const s = JSON.parse(line) as ArticleSignals;
      byId.set(s.article_id, s);
    } catch {
      // rând scris pe jumătate
    }
  }
  return byId;
}

// unele titluri păstrează entități HTML (bug de extragere cunoscut în modul)
const NAMED: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", icirc: "î", Icirc: "Î", acirc: "â", Acirc: "Â" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (NAMED[e] ?? m),
  );

/** Toți creatorii modulului, cei cu mai multe știri despre ei primii (ca în interfața lui Costi). */
export async function pressCreators(): Promise<PressCreatorData[]> {
  const { loadConfig, STORE_ROOT, analysisFile, articlesFor, toClusters, creatorTone, toneFor } = await news();
  const [config, signals] = await Promise.all([loadConfig(), signalsById(join(STORE_ROOT, analysisFile.signals))]);
  const out: PressCreatorData[] = [];
  for (const entity of config.entities) {
    // „despre el” se decide pe creator: toClusters marchează știrea ca subiect dacă articolul e despre oricine
    // (de exemplu o știre despre Selly în care Costi Max e doar pomenit)
    const clusters = toClusters(await articlesFor(entity.id, ALL_TIME_DAYS)).map((c) => ({
      ...c,
      is_primary_subject: c.members.some((m) => m.relevance.primary_entity_ids.includes(entity.id)),
    }));
    const tone = creatorTone(clusters, signals, entity.id);
    out.push({
      id: entity.id,
      handle: entity.handle ?? entity.id,
      displayName: entity.display_name,
      nameConfirmed: entity.confidence === "confirmed",
      toneStatus: tone.status === "scored" ? "SCORED" : tone.status === "insufficient" ? "INSUFFICIENT" : "NONE",
      toneNote: tone.note,
      stories: clusters.map((c) => {
        const s = signals.get(c.canonical.id);
        const t = s ? toneFor(s, entity.id) : null;
        return {
          id: c.cluster_id,
          title: decode(c.canonical.title),
          excerpt: decode(c.canonical.excerpt),
          url: c.canonical.canonical_url,
          publishedAt: c.published_at,
          outlets: c.outlets,
          copies: c.members.length,
          isPrimarySubject: c.is_primary_subject,
          tone: t ? (t.label.toUpperCase() as PressCreatorData["stories"][number]["tone"]) : null,
          toneScore: t?.score ?? null,
          // ca în interfața lui Costi: întâi cuvintele negative, cel mult 6
          toneWords: t ? [...Object.keys(t.terms.negative).map((w) => `-${w}`), ...Object.keys(t.terms.positive).map((w) => `+${w}`)].slice(0, 6) : [],
          salience: s ? (s.tfidf.salience[entity.id] ?? 0) : null,
        };
      }),
    });
  }
  const subject = (p: PressCreatorData) => p.stories.filter((s) => s.isPrimarySubject).length;
  return out.sort((a, b) => subject(b) - subject(a) || b.stories.length - a.stories.length || a.displayName.localeCompare(b.displayName, "ro"));
}

// ---------------------------------------------------------------------------
// Colectarea la cerere: aceeași căutare live ca butonul din interfața modulului (GET /api/search, ultimele 60 de zile),
// cerută serverului news-ingestion (`npm run ui`), apoi reconstruirea analizei de ton (POST /api/signals).
// Codul modulului rămâne singurul care descarcă articole; aici doar urmărim progresul.

const NEWS_URL = process.env.NEWS_URL ?? "http://127.0.0.1:4321";

export interface PressCollectionData {
  creatorId: string;
  status: "RUNNING" | "DONE" | "FAILED";
  phase: string | null;
  discovered: number;
  stored: number;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
}

const collections = new Map<string, PressCollectionData>();

export const collectionOf = (creatorId: string) => collections.get(creatorId) ?? null;

export function startCollection(creatorId: string): PressCollectionData {
  const running = collections.get(creatorId);
  if (running?.status === "RUNNING") return running;
  const c: PressCollectionData = {
    creatorId,
    status: "RUNNING",
    phase: null,
    discovered: 0,
    stored: 0,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
  };
  collections.set(creatorId, c);
  void collect(c);
  return c;
}

async function collect(c: PressCollectionData) {
  const q = `entity=${encodeURIComponent(c.creatorId)}`;
  try {
    const res = await fetch(`${NEWS_URL}/api/search?${q}&days=60`);
    if (!res.ok || !res.body) throw new Error(`serverul de știri a răspuns ${res.status}: ${(await res.text()).slice(0, 200)}`);
    // flux server-sent events: blocuri „event: x\ndata: {...}” separate de un rând gol
    const decoder = new TextDecoder();
    let buf = "";
    for await (const chunk of res.body) {
      buf += decoder.decode(chunk, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const event = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (!event || !data) continue;
        const d = JSON.parse(data) as { name?: string; discovered?: number; stored?: number };
        if (event === "phase") c.phase = d.name ?? null;
        if (event === "tally" || event === "done") {
          c.discovered = d.discovered ?? c.discovered;
          c.stored = d.stored ?? c.stored;
        }
      }
    }
    if (c.stored > 0) {
      c.phase = "signals";
      const r = await fetch(`${NEWS_URL}/api/signals?${q}`, { method: "POST" });
      if (!r.ok) throw new Error(`analiza de ton a eșuat: ${r.status}`);
    }
    c.status = "DONE";
  } catch (e) {
    c.status = "FAILED";
    const msg = e instanceof Error ? e.message : String(e);
    c.error = /fetch failed|ECONNREFUSED/.test(msg)
      ? `Serverul de știri nu răspunde la ${NEWS_URL}. Porniți-l din news-ingestion/ cu „npm run ui”.`
      : msg;
  } finally {
    c.finishedAt = new Date().toISOString();
  }
}
