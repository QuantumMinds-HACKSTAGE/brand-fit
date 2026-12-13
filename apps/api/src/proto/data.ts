// Tipurile rândurilor în memorie, în forma tabelelor din doc/02-contracte-api-si-date.md (snake_case).
// Portat din apps/web/mocks/data.ts: aceleași tipuri și criterii, fără datele fictive. Datele reale le încarcă store.ts
// din snapshot-ul de pe computebox (apps/api/scripts/snapshot.sh).

import type { ParsedBrief } from "@brand-fit/shared";

export type Platform = "tiktok" | "instagram" | "youtube";

/** Tipul dovezii și certitudinea lui (02, DossierDiff). */
export type EvidenceType = "reclama_marcata" | "mentiune_explicita" | "frame" | "ambiguu";
export const CERTAINTY: Record<EvidenceType, number> = { reclama_marcata: 1, mentiune_explicita: 0.8, frame: 0.6, ambiguu: 0.3 };

export interface InfluencerRow {
  id: number;
  handle: string;
  platform: Platform;
  display_name: string | null;
  in_roster: boolean;
  is_analyzed: boolean;
  followers: number | null;
  aliases: string[];
  tracked: boolean;
  watch_brief: string | null;
  added_at: string;
}

export interface VideoRow {
  id: string;
  influencer_id: number;
  platform: Platform;
  url: string;
  posted_at: string;
  caption: string;
  sound_title: string | null;
  metrics: { views: number; likes: number; comments: number; shares: number; saves?: number };
  processed_at: string | null;
  transcript: string | null;
  top_comments: { text: string; likes?: number }[];
  /** Ce „văd” transcrierea și detecțiile vizuale confirmate în clip; textul în care caută condițiile din brief (14). */
  signals: { text: string; evidence_type: EvidenceType }[];
}

export interface CriterionRow {
  id: string;
  name: string;
  question: string;
  type: "text" | "scale" | "list";
  source: "llm" | "computed";
  default_weight: number;
  is_risk: boolean;
}

export interface EvidenceRow {
  video_id: string;
  quote: string;
  posted_at: string;
  item: string | null; // elementul din value la care se referă (brand, temă); null la criteriile text
  evidence_type: EvidenceType | null; // null la criteriile calculate
}

export interface DossierRow {
  influencer_id: number;
  criterion_id: string;
  status: "are_informatii" | "fara_informatii";
  summary: string | null;
  value: unknown;
  confidence: number;
  evidence: EvidenceRow[];
  updated_at: string;
}

export type InteractionKind = "co_appearance" | "duet_stitch" | "mention" | "shared_sound" | "shared_brand";

export interface InteractionRow {
  id: number;
  video_id: string;
  src_id: number;
  dst_id: number;
  type: InteractionKind;
  source: "metadata" | "llm";
  ts: string;
  evidence_text: string | null;
}

export interface EdgeRow {
  src_id: number;
  dst_id: number;
  weight: number;
  affinity: number;
  breakdown: Record<string, number>;
  updated_at: string;
}

export interface CampaignRow {
  id: number;
  name: string;
  brief: string;
  parsed: ParsedBrief;
  lambda: number;
  active: boolean;
  created_at: string;
  /** Influencerii scoși de un om din această campanie: nu se scorează și nu apar în clasament sau în echipă. */
  excluded_influencers?: number[];
  /** Lista aleasă de un om: dacă există, doar acești influenceri se scorează pentru campanie. */
  included_influencers?: number[];
  /** Analiza în fundal după creare (parsare → fit → riscuri → scor → rezumat); lipsă în state.json vechi = "ready". */
  status?: "analyzing" | "ready" | "failed";
  /** Etapa curentă a analizei: „brief”, „fit” (done/total creatori), „riscuri”, „scor”, „rezumat”; null când e gata. */
  progress?: { stage: string; done: number; total: number } | null;
  /** Rezumatul campaniei scris de model (echipa propusă, scoruri, riscuri); null fără model sau încă necalculat. */
  summary?: string | null;
  /** Motivul eșecului analizei, când status = "failed". */
  error?: string;
}

export interface ScoreRow {
  campaign_id: number;
  influencer_id: number;
  fit: number;
  risk: number;
  penalty: number;
  score: number;
  unverified: string[];
  explanation: {
    /** reason: de ce are criteriul potrivirea asta (din fit.ts sau, fără model, din dosar); lipsă în scorurile vechi. */
    fit_breakdown: { criterion_id: string; match: number; weight: number; video_ids: string[]; reason?: string }[];
    own_risk: { criterion_id: string | null; condition: string; severity: number; confidence: number; video_ids: string[] } | null;
    penalties: {
      neighbor_id: number;
      w: number;
      neighbor_risk: number;
      delta: number;
      reason: string;
      video_ids: string[];
    }[];
    text: string;
  };
}

export interface RunRow {
  id: number;
  trigger: "schedule" | "manual_all" | "manual_one";
  status: "running" | "done" | "failed";
  started_at: string;
  finished_at: string | null;
  accounts_checked: number;
  new_videos: number;
  alerts_created: number;
  report_md: string | null;
  errors: unknown[];
}

export interface AlertRow {
  id: number;
  run_id: number | null;
  influencer_id: number;
  campaign_id: number | null;
  type: string;
  severity: "mare" | "medie" | "informativ";
  title: string;
  details: Record<string, unknown>;
  video_ids: string[];
  created_at: string;
  read_at: string | null;
}

export interface MetricsRow {
  medianViews: number;
  engagementRate: number;
  growth: number;
  postsPerWeek: number;
  anomalyScore: number;
}

// ---------------------------------------------------------------------------
// Criteriile, din doc/04-criterii.md

export const CRITERIA: CriterionRow[] = [
  { id: "nisa_teme", name: "Nișă și teme", question: "Despre ce teme face conținut? Listează temele principale.", type: "list", source: "llm", default_weight: 1.0, is_risk: false },
  { id: "format_stil", name: "Format și stil", question: "Ce formate folosește (skit, vlog, dans, educațional, review) și cum e calitatea producției?", type: "text", source: "llm", default_weight: 0.6, is_risk: false },
  { id: "ton_limbaj", name: "Ton și limbaj", question: "Cum vorbește? Ce registru și ton are, folosește limbaj vulgar sau umor agresiv, e potrivit pentru familie?", type: "text", source: "llm", default_weight: 0.8, is_risk: false },
  { id: "colaborari_comerciale", name: "Colaborări comerciale", question: "Ce branduri menționează, afișează sau promovează? Care colaborări sunt marcate ca reclamă? Pentru ce tipuri de branduri face campanii?", type: "list", source: "llm", default_weight: 0.8, is_risk: false },
  { id: "valori_asumate", name: "Valori asumate public", question: "Ce cauze sau mesaje susține explicit (sport, educație, sustenabilitate, sănătate mintală)?", type: "list", source: "llm", default_weight: 0.5, is_risk: false },
  { id: "muzica", name: "Muzică folosită", question: "Ce piese și artiști folosește în clipuri?", type: "list", source: "llm", default_weight: 0.4, is_risk: false },
  { id: "limba_piata", name: "Limbă și piață", question: "În ce limbi vorbește și pentru ce piață pare făcut conținutul?", type: "list", source: "llm", default_weight: 0.7, is_risk: false },
  { id: "reactia_audientei", name: "Reacția audienței", question: "Cum reacționează audiența în comentarii (sentiment, teme recurente, limba comentariilor)?", type: "text", source: "llm", default_weight: 0.6, is_risk: false },
  { id: "performanta", name: "Performanță", question: "Views medii și engagement rate pe ultimele clipuri.", type: "scale", source: "computed", default_weight: 0.8, is_risk: false },
  { id: "crestere", name: "Ritm de creștere", question: "Viteza și accelerația views și followeri.", type: "scale", source: "computed", default_weight: 0.5, is_risk: false },
  { id: "frecventa_postari", name: "Frecvența postărilor", question: "Clipuri pe săptămână și regularitate.", type: "scale", source: "computed", default_weight: 0.3, is_risk: false },
  { id: "autenticitate", name: "Autenticitate engagement", question: "Există anomalii între views, like-uri și comentarii care sugerează engagement cumpărat?", type: "scale", source: "computed", default_weight: 0.7, is_risk: true },
];

// ---------------------------------------------------------------------------
// Rânduri fără date inițiale: campaniile se creează din site sau din scripts/seedCampaigns.ts

export const CAMPAIGNS: CampaignRow[] = [];
