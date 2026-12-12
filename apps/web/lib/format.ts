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
  brand_safety_nou: "Brand safety nou",
  concurent_promovat: "Concurent promovat",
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
