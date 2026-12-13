// Vocabularul temelor, comun pentru parsarea brief-ului (fără model) și pentru scorare.
// Etichetele sunt cele din dosare (nisa_teme, value.items[].name); cheile sunt cuvinte din brief-uri, în română și engleză,
// fără diacritice. O cheie se potrivește cu începutul unui cuvânt ("retet" → „rețete”); o cheie care se termină
// în "$" trebuie să fie cuvântul întreg ("auto$" nu prinde „autentic”); o cheie cu spațiu se caută ca expresie.

import { db, norm } from "./store";

export const THEMES: { label: string; keys: string[] }[] = [
  { label: "mâncare și gătit", keys: ["mancar", "gustar", "food", "gati", "gatesc", "retet", "bucatar", "cook", "recipe", "chef$", "restaurant", "snack", "culinar", "gastronom", "desert", "prajitur", "patiser", "pastry", "pastries", "pizza", "burger", "street food", "degustar", "mukbang"] },
  { label: "frumusețe și îngrijire", keys: ["frumuset", "ingrijir", "beauty", "skincare", "skin care", "machiaj", "makeup", "make-up", "cosmetic", "ten$", "crem", "ruj$", "parfum", "manichiur", "unghii", "coafur"] },
  { label: "modă", keys: ["moda$", "fashion", "haine", "vestimentar", "imbracamint", "outfit", "streetwear", "croitor", "sneakers", "garderob"] },
  { label: "auto-moto", keys: ["auto$", "auto-moto", "masin", "car$", "cars$", "automobil", "moto$", "motociclet", "motoare", "tuning", "drift", "bmw$", "audi$", "dacia$", "mercedes"] },
  { label: "fitness și sport", keys: ["fitness", "sport", "sala$", "gym$", "antrenament", "workout", "alergar", "running", "crossfit", "bodybuilding"] },
  { label: "fotbal", keys: ["fotbal", "football", "soccer", "meci"] },
  { label: "gaming", keys: ["gaming", "gamer", "jocuri video", "joc video", "videogame", "video game", "esport", "e-sport", "twitch", "playstation", "xbox", "nintendo", "minecraft", "fortnite", "consola"] },
  { label: "călătorii", keys: ["calator", "travel", "vacant", "turism", "turist", "hotel", "zbor", "trip$", "destinati"] },
  { label: "tehnologie", keys: ["tehnolog", "tech$", "gadget", "smartphone", "telefon", "laptop", "software", "electronic", "hardware"] },
  { label: "muzică", keys: ["muzic", "music", "cantec", "melodi", "concert", "festival", "rapper", "hip-hop", "manele", "dj$", "cantaret"] },
  { label: "umor", keys: ["umor", "comedi", "comedy", "amuzant", "funny", "glum", "skit", "sketch", "parodi", "haios", "meme"] },
  { label: "relații și familie", keys: ["famil", "relati", "cuplu", "relationship"] },
  { label: "parenting", keys: ["parenting", "parinti", "mamic", "mama$", "tata$", "copii", "copil", "bebe", "baby", "kids"] },
  { label: "bani și afaceri", keys: ["bani$", "afacer", "business", "financ", "finance", "invest", "econom", "banca", "bancar", "crypto", "antreprenor", "startup"] },
  { label: "casă și decor", keys: ["decor", "casa$", "interior", "amenaj", "home$", "renovar", "mobilier"] },
  { label: "animale", keys: ["animal", "pet$", "pets$", "caine", "catel", "pisic", "dog$", "dogs$"] },
  { label: "sănătate și nutriție", keys: ["sanatat", "nutriti", "health", "dieta", "diet$", "wellness", "suplimente", "vitamin", "proteic"] },
  { label: "dans", keys: ["dans", "dance", "coregraf"] },
  { label: "shopping și haul", keys: ["shopping", "haul", "cumparatur", "unboxing", "reduceri", "black friday"] },
  { label: "divertisment și vedete", keys: ["vedet", "celebr", "divertisment", "entertainment", "showbiz", "monden"] },
  { label: "educație", keys: ["educa", "invata", "lectii"] },
  { label: "școală și studenție", keys: ["scoal", "student", "facultat", "liceu", "examen", "universit"] },
  { label: "artă și creație", keys: ["arta$", "pictur", "desen", "ilustrat", "handmade", "diy$", "craft"] },
  { label: "lifestyle", keys: ["lifestyle", "stil de viata", "vlog", "day in my life", "viata de zi cu zi"] },
  { label: "dezvoltare personală", keys: ["dezvoltare personala", "motivati", "self-improvement", "productivit", "mindset"] },
  { label: "film", keys: ["film$", "filme$", "cinema", "movie", "serial"] },
  { label: "anime", keys: ["anime", "manga"] },
  { label: "cărți și lectură", keys: ["carti$", "carte$", "lectur", "book$", "books$", "booktok"] },
  { label: "sărbători", keys: ["sarbator", "craciun", "christmas", "halloween", "revelion"] },
  { label: "actualitate și social", keys: ["actualitat", "stiri", "news$"] },
  { label: "băuturi", keys: ["bautur", "drinks$", "cocktail", "cafe", "coffee"] },
  { label: "băuturi energizante", keys: ["energizant", "energy drink"] },
];

const words = (s: string) => norm(s).split(/[^a-z0-9]+/).filter(Boolean);

function keyMatches(key: string, ws: string[], joined: string) {
  if (/[^a-z0-9$]/.test(key)) return ` ${joined} `.includes(` ${words(key).join(" ")} `);
  if (key.endsWith("$")) return ws.includes(key.slice(0, -1));
  return ws.some((w) => w.startsWith(key));
}

/**
 * Etichetele de temă din text. `vocab` = etichete în plus (de exemplu cele din dosarele încărcate),
 * care se potrivesc doar când apar întregi în text.
 */
export function themesIn(text: string, vocab: string[] = []): string[] {
  const ws = words(text);
  const joined = ws.join(" ");
  const whole = (label: string) => (/[^a-z0-9]/.test(norm(label)) ? norm(label) : `${norm(label)}$`);
  const out = THEMES.filter((t) => [whole(t.label), ...t.keys].some((k) => keyMatches(k, ws, joined))).map((t) => t.label);
  for (const v of vocab) if (!out.includes(v) && keyMatches(whole(v), ws, joined)) out.push(v);
  return out;
}

/** Cele două texte au cel puțin o temă comună. */
export const sharesTheme = (a: string, b: string) => {
  const ta = themesIn(a);
  return ta.length > 0 && themesIn(b).some((t) => ta.includes(t));
};

/** Etichetele de temă din dosarele încărcate, cele mai frecvente primele. */
export function dossierThemes(): string[] {
  const n = new Map<string, number>();
  for (const e of db.dossier) {
    if (e.criterion_id !== "nisa_teme") continue;
    for (const it of (e.value as { items?: { name: string }[] } | null)?.items ?? []) n.set(it.name, (n.get(it.name) ?? 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}
