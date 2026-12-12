// Semnalele din clipuri: numele categoriilor și cele trei trepte de siguranță. Culoarea arată treapta, nu categoria:
// roșu = confirmat sau citat exact, galben = de verificat, gri = doar informativ (logo-uri, simboluri religioase).

export const CATEGORY_LABEL: Record<string, string> = {
  alcool: "Alcool",
  tutun_vape: "Tutun",
  pariuri: "Pariuri",
  droguri: "Droguri",
  violenta: "Violență",
  continut_sexual: "Conținut sexual",
  continut_politic: "Politică",
  controversa: "Controversă",
  gest_obscen: "Gest obscen",
  simbol_controversat: "Simbol controversat",
  limbaj_vulgar: "Limbaj vulgar",
  cascadorii_periculoase: "Cascadorii periculoase",
  afirmatii_medicale: "Afirmații medicale",
  afirmatii_financiare: "Afirmații financiare",
  continut_pentru_copii: "Conținut pentru copii",
  logo_brand: "Logo de brand",
  simbol_religios: "Simbol religios",
};
export const categoryLabel = (key: string) => CATEGORY_LABEL[key] ?? key.replace(/_/g, " ");

export type FlagTone = "solid" | "check" | "info";
export const flagTone = (f: { weight: number; status: string }): FlagTone => (f.weight <= 0 ? "info" : f.status === "TO_CHECK" ? "check" : "solid");

export const TONE_HEX: Record<FlagTone, string> = { solid: "#d62839", check: "#e9a23b", info: "#8b90a0" };

/** De unde vine semnalul, pe înțelesul omului. */
export const SOURCE_LABEL: Record<string, string> = {
  VISUAL: "văzut în imagine și confirmat",
  QUOTE: "citat exact din clip",
  WORD: "cuvânt găsit automat în transcriere",
};

export function fmtTime(sec: number | null | undefined) {
  if (sec == null) return "";
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Muchiile din rețea: perechea albastru–verde rămâne distinctă și pentru daltoniști. Roșul e doar pentru penalizare (06). */
export const LINK_STYLE = {
  COLLABORATION: { color: "#0f9d7a", dashed: false, label: "colaborare directă" },
  MENTION: { color: "#2f5bea", dashed: false, label: "mențiune" },
  SOUND: { color: "#a3a8b5", dashed: true, label: "doar sunet comun" },
} as const;
export const PENALIZING_COLOR = "#d62839";
export const UNMONITORED_COLOR = "#c9cdd6";
