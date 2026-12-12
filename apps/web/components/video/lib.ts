// Ajutoarele paginii unui clip: momentele semnalelor, etichetele lor și colorarea transcrierii.

import type { VideoPageQuery } from "@/gql/graphql";
import { categoryLabel, flagTone, fmtTime, SOURCE_LABEL, type FlagTone } from "@/lib/flags";

export type Clip = NonNullable<VideoPageQuery["video"]>;
export type Flag = Clip["flags"][number];
export type Line = Clip["transcript"][number];

/** Sfârșitul unui semnal; un citat fără sfârșit cunoscut primește două secunde, ca să se vadă pe linia timpului. */
export const endOf = (f: Flag) => Math.max(f.end ?? (f.start ?? 0) + 2, f.start ?? 0);

/** „0:55–0:58”; null când nu știm momentul. */
export function interval(f: Flag) {
  if (f.start == null) return null;
  const [a, b] = [fmtTime(f.start), fmtTime(f.end ?? f.start)];
  return `${a === b ? a : `${a}–${b}`}${f.timeEstimated ? " aprox." : ""}`;
}

/** Textul fără diacritice, de aceeași lungime ca originalul, deci cu aceleași poziții. */
export const fold = (s: string) => Array.from({ length: s.length }, (_, i) => s[i].normalize("NFD")[0].toLowerCase()[0]).join("");

export const metric = (v: { metrics: unknown }, key: string) => {
  const n = (v.metrics as Record<string, unknown> | null)?.[key];
  return typeof n === "number" ? n : null;
};

/** De unde vine semnalul. Un citat fără moment vine din descriere sau din fișa clipului, nu din vorbire. */
export function sourceText(f: Flag, caption: string | null) {
  const check = f.status === "TO_CHECK" ? "de verificat, " : "";
  if (f.source !== "QUOTE" || f.start != null) return check + SOURCE_LABEL[f.source];
  return check + (inCaption(f, caption) ? "citat din descrierea clipului" : "notat la citirea clipului, fără moment exact");
}
export const inCaption = (f: Flag, caption: string | null) => !!caption && fold(caption).includes(fold(f.text.trim()));

/** Un text e vorbă citată doar dacă l-am găsit în vorbire sau în descriere; restul sunt descrieri și nu primesc ghilimele. */
export const isQuote = (f: Flag, caption: string | null) => f.source === "WORD" || (f.source === "QUOTE" && (f.start != null || inCaption(f, caption)));

export const flagName = (f: Flag) => `${categoryLabel(f.category)}${flagTone(f) === "check" ? ", de verificat" : ""}`;

export interface Piece {
  text: string;
  tone: FlagTone | null;
  strong: boolean;
}

// la suprapuneri câștigă cuvântul, apoi propoziția; un cuvânt neverificat rămâne galben și într-o propoziție roșie
const RANK = (tone: FlagTone, strong: boolean) => (tone === "info" ? 0 : (strong ? 3 : 1) + (tone === "solid" ? 1 : 0));

/** Taie un text în bucăți după marcaje, fiecare cu cea mai importantă stare a ei. */
export function pieces(text: string, marks: { start: number; end: number; strong: boolean; tone: FlagTone }[]): Piece[] {
  const cuts = [...new Set([0, text.length, ...marks.flatMap((m) => [m.start, m.end])])].filter((x) => x >= 0 && x <= text.length).sort((a, b) => a - b);
  return cuts.slice(0, -1).map((from, i) => {
    const to = cuts[i + 1];
    const top = marks.filter((m) => m.start < to && m.end > from).sort((a, b) => RANK(b.tone, b.strong) - RANK(a.tone, a.strong))[0];
    return { text: text.slice(from, to), tone: top?.tone ?? null, strong: top?.strong ?? false };
  });
}

/** Cuvintele găsite, în textul unui semnal. */
export function termMarks(f: Flag) {
  const t = fold(f.text);
  const tone = flagTone(f);
  return f.terms.flatMap((term) => {
    const at = t.indexOf(fold(term));
    return at < 0 || !term ? [] : [{ start: at, end: at + term.length, strong: true, tone }];
  });
}
