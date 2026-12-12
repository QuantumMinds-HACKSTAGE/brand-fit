export const fmtScore = (x: number | null | undefined) => (x == null ? "–" : x.toFixed(2));

export const fmtPct = (x: number | null | undefined, digits = 1) => (x == null ? "–" : `${(x * 100).toFixed(digits)}%`);

export function fmtCount(n: number | null | undefined) {
  if (n == null) return "–";
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(Math.round(n));
}

const dateFmt = new Intl.DateTimeFormat("ro-RO", { day: "numeric", month: "short", year: "numeric" });
const dateTimeFmt = new Intl.DateTimeFormat("ro-RO", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export const fmtDate = (iso: string | null | undefined) => (iso ? dateFmt.format(new Date(iso)) : "–");
export const fmtDateTime = (iso: string | null | undefined) => (iso ? dateTimeFmt.format(new Date(iso)) : "–");

export function fmtAgo(iso: string | null | undefined) {
  if (!iso) return "–";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "acum câteva secunde";
  if (s < 3600) return `acum ${Math.round(s / 60)} min`;
  if (s < 86400) return `acum ${Math.round(s / 3600)} h`;
  const d = Math.round(s / 86400);
  return d === 1 ? "ieri" : `acum ${d} zile`;
}

export const fmtDelta = (d: number) => `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(2)}`;

/** Gri (0) → verde (1), codificarea scorului din 06-frontend.md */
export function scoreColor(score: number | null | undefined) {
  if (score == null) return "#94a3b8";
  const t = Math.max(0, Math.min(1, score));
  const from = [203, 213, 225]; // slate-300
  const to = [22, 163, 74]; // green-600
  const c = from.map((f, i) => Math.round(f + (to[i] - f) * t));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

export const RISK_THRESHOLD = 0.3;

export const PLATFORM_LABEL: Record<string, string> = { TIKTOK: "TikTok", INSTAGRAM: "Instagram", YOUTUBE: "YouTube" };

export const SEVERITY_LABEL: Record<string, string> = { MARE: "mare", MEDIE: "medie", INFORMATIV: "informativ" };

export const ALERT_TYPE_LABEL: Record<string, string> = {
  conditie_exclusa: "Condiție exclusă găsită",
  asociere_riscanta: "Asociere riscantă",
  scadere_scor: "Scădere de scor",
  anomalie_engagement: "Anomalie de engagement",
  crestere_rapida: "Creștere rapidă",
  inactivitate: "Inactivitate",
  criteriu_custom: "Criteriu urmărit",
};

export const INTERACTION_LABEL: Record<string, string> = {
  CO_APPEARANCE: "Co-apariție",
  DUET_STITCH: "Duet / stitch",
  MENTION: "Mențiune",
  SHARED_SOUND: "Sunet comun",
  SHARED_BRAND: "Brand comun",
};

export const TRIGGER_LABEL: Record<string, string> = {
  SCHEDULE: "Săptămânal",
  MANUAL_ALL: "La cerere, toate conturile",
  MANUAL_ONE: "La cerere, un influencer",
};

export const STATUS_LABEL: Record<string, string> = { RUNNING: "în curs", DONE: "terminată", FAILED: "eșuată" };

/** Tipul dovezii și certitudinea lui (02, DossierDiff). Sub 0.8, dovada se arată „de verificat” (05). */
export const EVIDENCE_TYPE: Record<string, { label: string; certainty: number; hint: string }> = {
  RECLAMA_MARCATA: { label: "reclamă marcată", certainty: 1, hint: "#ad, #reclamă, parteneriat plătit sau cod promoțional" },
  MENTIUNE_EXPLICITA: { label: "mențiune explicită", certainty: 0.8, hint: "Spus sau scris explicit în transcript sau descriere" },
  FRAME: { label: "doar în cadru", certainty: 0.6, hint: "Vizibil doar în imagine (inclusiv o detecție vizuală confirmată)" },
  AMBIGUU: { label: "ambiguu", certainty: 0.3, hint: "Poate fi interpretat și altfel" },
};

export const PROFILE_THEME_LABEL: Record<string, string> = {
  vorbire: "Cum vorbește",
  teme: "Teme",
  formate: "Formate",
  campanii: "Campanii",
  audienta: "Audiența",
  muzica_limba: "Muzică și limbă",
};

/** Starea unui cont: analizat, în coadă (adăugat, încă neprocesat) sau extern (apare doar în graf). */
export function accountStatus(i: { isAnalyzed: boolean; tracked: boolean; videoCount: number; processedCount: number }) {
  if (i.isAnalyzed) return { key: "analyzed", label: "analizat", tone: "emerald" } as const;
  if (!i.tracked) return { key: "external", label: "extern", tone: "slate" } as const;
  if (i.videoCount > 0) return { key: "processing", label: "în procesare", tone: "sky" } as const;
  return { key: "queued", label: "în coadă", tone: "amber" } as const;
}

/**
 * Acceptă un handle („@nume”, „nume”) sau link-ul profilului și întoarce platforma și handle-ul.
 * Platforma din link are prioritate față de cea aleasă în formular.
 */
export function parseAccount(raw: string): { handle: string; platform: "TIKTOK" | "INSTAGRAM" | "YOUTUBE" | null } {
  const t = raw.trim();
  const url = /^(?:https?:\/\/)?(?:www\.|m\.)?(tiktok|instagram|youtube)\.com\/@?([^/?#\s]+)/i.exec(t);
  if (url) return { platform: url[1].toUpperCase() as "TIKTOK" | "INSTAGRAM" | "YOUTUBE", handle: url[2].toLowerCase() };
  return { platform: null, handle: t.replace(/^@/, "").toLowerCase() };
}

/**
 * Împarte brief-ul de urmărire în întrebări: câte una pe rând, sau propozițiile separate prin „?”, „;” sau „.”.
 * Fiecare întrebare devine un criteriu urmărit (14); omul le vede și le poate scoate înainte de trimitere.
 */
export function splitBrief(brief: string): string[] {
  const parts = brief
    .split(/\n+|;|(?<=[?.!])\s+/)
    .map((x) => x.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, "").trim())
    .filter((x) => x.length >= 4);
  return [...new Set(parts)].slice(0, 12);
}
