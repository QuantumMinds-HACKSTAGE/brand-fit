// Date mock în forma tabelelor din doc/02-contracte-api-si-date.md (snake_case).
// Toate conturile sunt FICTIVE (prefix „mock.”), ca să nu atribuim semnale de risc unor oameni reali.
// Se resetează la fiecare reîncărcare a paginii.

import type { ParsedBrief } from "@brand-fit/shared";

export type Platform = "tiktok" | "instagram" | "youtube";

export interface InfluencerRow {
  id: number;
  handle: string;
  platform: Platform;
  display_name: string | null;
  in_roster: boolean;
  is_analyzed: boolean;
  followers: number | null;
  aliases: string[];
}

export interface VideoRow {
  id: string;
  influencer_id: number;
  platform: Platform;
  url: string;
  posted_at: string;
  caption: string;
  sound_title: string | null;
  metrics: { views: number; likes: number; comments: number; shares: number };
  processed_at: string | null;
}

export interface CriterionRow {
  id: string;
  name: string;
  question: string;
  type: "text" | "scale" | "list" | "flags";
  source: "llm" | "computed";
  default_weight: number;
  is_risk: boolean;
}

export interface EvidenceRow {
  video_id: string;
  quote: string;
  posted_at: string;
  item?: string; // elementul din value la care se referă (flag, brand, temă)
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
    fit_breakdown: { criterion_id: string; match: number; weight: number; video_ids: string[] }[];
    own_risk: { criterion_id: string; severity: number; confidence: number; video_ids: string[] } | null;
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
  { id: "ton_limbaj", name: "Ton și limbaj", question: "Ce registru și ton are? Folosește limbaj vulgar sau umor agresiv? E potrivit pentru familie?", type: "text", source: "llm", default_weight: 0.8, is_risk: false },
  { id: "brand_safety", name: "Brand safety", question: "Apar alcool, tutun sau vape, pariuri, violență, conținut politic, droguri, conținut sexual explicit sau controverse?", type: "flags", source: "llm", default_weight: 1.0, is_risk: true },
  { id: "colaborari_comerciale", name: "Colaborări comerciale", question: "Ce branduri menționează, afișează sau promovează? Care colaborări sunt marcate ca reclamă?", type: "list", source: "llm", default_weight: 0.8, is_risk: true },
  { id: "valori_asumate", name: "Valori asumate public", question: "Ce cauze sau mesaje susține explicit (sport, educație, sustenabilitate, sănătate mintală)?", type: "list", source: "llm", default_weight: 0.5, is_risk: false },
  { id: "muzica", name: "Muzică folosită", question: "Ce piese și artiști folosește în clipuri?", type: "list", source: "llm", default_weight: 0.4, is_risk: false },
  { id: "limba_piata", name: "Limbă și piață", question: "În ce limbi vorbește și pentru ce piață pare făcut conținutul?", type: "list", source: "llm", default_weight: 0.7, is_risk: false },
  { id: "reactia_audientei", name: "Reacția audienței", question: "Cum reacționează audiența în comentarii (sentiment, teme recurente, limba comentariilor)?", type: "text", source: "llm", default_weight: 0.6, is_risk: false },
  { id: "performanta", name: "Performanță", question: "Views medii și engagement rate pe ultimele clipuri.", type: "scale", source: "computed", default_weight: 0.8, is_risk: false },
  { id: "crestere", name: "Ritm de creștere", question: "Viteza și accelerația views și followeri.", type: "scale", source: "computed", default_weight: 0.5, is_risk: false },
  { id: "frecventa_postari", name: "Frecvența postărilor", question: "Clipuri pe săptămână și regularitate.", type: "scale", source: "computed", default_weight: 0.3, is_risk: false },
  { id: "autenticitate", name: "Autenticitate engagement", question: "Există anomalii între views, like-uri și comentarii care sugerează engagement cumpărat?", type: "scale", source: "computed", default_weight: 0.7, is_risk: true },
];

export const BRAND_SAFETY_FLAGS = [
  "alcool",
  "tutun_vape",
  "pariuri",
  "violenta",
  "continut_politic",
  "droguri",
  "continut_sexual",
  "controversa",
] as const;

// ---------------------------------------------------------------------------
// Influencerii și profilurile din care se construiesc dosarele

export const INFLUENCERS: InfluencerRow[] = [
  { id: 1, handle: "mock.ana", platform: "tiktok", display_name: "Ana (mock)", in_roster: true, is_analyzed: true, followers: 820_000, aliases: ["Ana"] },
  { id: 2, handle: "mock.bogdan", platform: "tiktok", display_name: "Bogdan (mock)", in_roster: false, is_analyzed: true, followers: 640_000, aliases: ["Bogdan"] },
  { id: 3, handle: "mock.carla", platform: "instagram", display_name: "Carla (mock)", in_roster: true, is_analyzed: true, followers: 1_200_000, aliases: ["Carla"] },
  { id: 4, handle: "mock.dani", platform: "tiktok", display_name: "Dani (mock)", in_roster: true, is_analyzed: true, followers: 450_000, aliases: ["Dani"] },
  { id: 5, handle: "mock.elena", platform: "youtube", display_name: "Elena (mock)", in_roster: true, is_analyzed: true, followers: 300_000, aliases: ["Elena"] },
  { id: 6, handle: "mock.florin", platform: "tiktok", display_name: "Florin (mock)", in_roster: true, is_analyzed: true, followers: 950_000, aliases: ["Florin"] },
  { id: 7, handle: "mock.geo", platform: "tiktok", display_name: "Geo (mock)", in_roster: true, is_analyzed: true, followers: 600_000, aliases: ["Geo"] },
  { id: 8, handle: "mock.ioana", platform: "instagram", display_name: "Ioana (mock)", in_roster: true, is_analyzed: true, followers: 210_000, aliases: ["Ioana"] },
  { id: 9, handle: "mock.luca", platform: "tiktok", display_name: "Luca (mock)", in_roster: true, is_analyzed: true, followers: 380_000, aliases: ["Luca"] },
  { id: 10, handle: "mock.maria", platform: "youtube", display_name: "Maria (mock)", in_roster: false, is_analyzed: true, followers: 150_000, aliases: ["Maria"] },
  { id: 11, handle: "mock.nicu", platform: "tiktok", display_name: "Nicu (mock)", in_roster: false, is_analyzed: true, followers: 520_000, aliases: ["Nicu"] },
  { id: 12, handle: "mock.oana", platform: "instagram", display_name: "Oana (mock)", in_roster: true, is_analyzed: true, followers: 700_000, aliases: ["Oana"] },
  { id: 13, handle: "mock.paul", platform: "youtube", display_name: "Paul (mock)", in_roster: true, is_analyzed: true, followers: 90_000, aliases: ["Paul"] },
  { id: 14, handle: "mock.radu", platform: "tiktok", display_name: "Radu (mock)", in_roster: false, is_analyzed: true, followers: 1_500_000, aliases: ["Radu"] },
  { id: 15, handle: "ext.sorin", platform: "tiktok", display_name: null, in_roster: false, is_analyzed: false, followers: null, aliases: [] },
  { id: 16, handle: "ext.teo", platform: "tiktok", display_name: null, in_roster: false, is_analyzed: false, followers: null, aliases: [] },
  { id: 17, handle: "ext.vali", platform: "instagram", display_name: null, in_roster: false, is_analyzed: false, followers: null, aliases: [] },
];

/** [element, număr de clipuri-dovadă, opțiuni] */
export type Item = [string, number, { old?: boolean }?];

export interface Profile {
  id: number;
  summary: string;
  themes?: Item[];
  format?: string;
  tone?: string;
  audience?: string;
  flags?: Item[];
  brands?: Item[];
  values?: Item[];
  music?: Item[];
  languages?: Item[];
  metrics: MetricsRow;
}

export const PROFILES: Profile[] = [
  {
    id: 1,
    summary: "Creatoare de lifestyle și dans, cu clipuri scurte, energice, în română. Colaborează des cu mock.oana și mock.bogdan. Nu au fost găsite semnale de brand safety proprii.",
    themes: [["dans", 6], ["lifestyle", 5], ["sport", 2]],
    format: "Coregrafii scurte și vlog-uri de zi, producție îngrijită, montaj rapid.",
    tone: "Energic, cu umor, registru colocvial curat.",
    audience: "Comentarii pozitive, mulți cer tutoriale de dans; majoritar în română.",
    brands: [["Nike", 2]],
    music: [["Global Records hits", 4]],
    languages: [["română", 8]],
    metrics: { medianViews: 210_000, engagementRate: 0.081, growth: 0.06, postsPerWeek: 3.2, anomalyScore: 0.08 },
  },
  {
    id: 2,
    summary: "Creator de pranks și provocări. Promovează constant un site de pariuri, marcat ca reclamă. Apare frecvent cu mock.ana și mock.radu.",
    themes: [["pranks", 5], ["provocări", 4], ["umor", 3]],
    format: "Skit-uri filmate pe stradă, montaj rapid.",
    tone: "Umor agresiv, registru colocvial.",
    flags: [["pariuri", 4]],
    brands: [["Superbet", 4]],
    languages: [["română", 8]],
    metrics: { medianViews: 180_000, engagementRate: 0.054, growth: 0.02, postsPerWeek: 4.1, anomalyScore: 0.21 },
  },
  {
    id: 3,
    summary: "Creatoare de fashion și beauty pe Instagram. Colaborări comerciale frecvente cu branduri de cosmetice. Alcoolul apare în două clipuri de petrecere.",
    themes: [["fashion", 6], ["beauty", 5], ["lifestyle", 3]],
    format: "Reels de styling și GRWM, producție de calitate.",
    tone: "Cald, aspirațional, registru îngrijit.",
    flags: [["alcool", 2]],
    brands: [["Sephora", 3], ["Absolut", 1]],
    values: [["sustenabilitate", 1]],
    languages: [["română", 6], ["engleză", 2]],
    audience: "Comentarii despre produse și ținute, sentiment pozitiv.",
    metrics: { medianViews: 260_000, engagementRate: 0.049, growth: 0.03, postsPerWeek: 2.4, anomalyScore: 0.12 },
  },
  {
    id: 4,
    summary: "Creator de gaming și tech, cu reacții și clipuri de gameplay. Colaborează des cu mock.luca.",
    themes: [["gaming", 7], ["tech", 3]],
    format: "Clipuri de gameplay cu comentariu, reacții.",
    tone: "Energic, umor de comunitate, registru colocvial.",
    brands: [["Logitech", 2]],
    languages: [["română", 8]],
    audience: "Comunitate tânără, comentarii despre jocuri.",
    metrics: { medianViews: 95_000, engagementRate: 0.072, growth: 0.09, postsPerWeek: 3.8, anomalyScore: 0.1 },
  },
  {
    id: 5,
    summary: "Creatoare de conținut educațional despre științe și sustenabilitate, cu clipuri lungi pe YouTube. Ton calm, potrivit pentru familie.",
    themes: [["educație", 6], ["știință", 4], ["familie", 2]],
    format: "Clipuri educaționale explicative, producție bună.",
    tone: "Cald, calm, potrivit pentru familie.",
    values: [["educație", 4], ["sustenabilitate", 3]],
    languages: [["română", 8]],
    audience: "Părinți și profesori, comentarii foarte pozitive.",
    metrics: { medianViews: 42_000, engagementRate: 0.061, growth: 0.04, postsPerWeek: 1.2, anomalyScore: 0.05 },
  },
  {
    id: 6,
    summary: "Creator de skit-uri de comedie, cu umor agresiv. Colaborează cu mock.ana și mock.carla.",
    themes: [["umor", 7], ["skit", 5], ["lifestyle", 1]],
    format: "Skit-uri cu personaje recurente.",
    tone: "Umor agresiv, limbaj vulgar frecvent, registru colocvial.",
    brands: [["Glovo", 2]],
    languages: [["română", 8]],
    audience: "Audiență mare, comentarii cu citate din skit-uri.",
    metrics: { medianViews: 320_000, engagementRate: 0.067, growth: 0.05, postsPerWeek: 3.5, anomalyScore: 0.14 },
  },
  {
    id: 7,
    summary: "Artist și creator muzical, cu clipuri din studio și concerte. Promovează recent o băutură energizantă concurentă.",
    themes: [["muzică", 7], ["lifestyle", 2], ["sport", 1]],
    format: "Clipuri din studio, fragmente de concert.",
    tone: "Energic, umor, registru colocvial.",
    brands: [["Red Bull", 3]],
    music: [["piese proprii", 6]],
    languages: [["română", 7]],
    metrics: { medianViews: 150_000, engagementRate: 0.058, growth: 0.07, postsPerWeek: 2.9, anomalyScore: 0.09 },
  },
  {
    id: 8,
    summary: "Creatoare de fitness și sport, cu antrenamente și rețete. Susține explicit sportul și sănătatea mintală.",
    themes: [["sport", 6], ["fitness", 5], ["lifestyle", 2]],
    format: "Antrenamente filmate, tutoriale scurte.",
    tone: "Energic, motivațional, registru curat.",
    brands: [["Decathlon", 2]],
    values: [["sport", 4], ["sănătate mintală", 2]],
    languages: [["română", 8]],
    metrics: { medianViews: 71_000, engagementRate: 0.083, growth: 0.11, postsPerWeek: 4.0, anomalyScore: 0.07 },
  },
  {
    id: 9,
    summary: "Creator de gaming și tech. A promovat o băutură energizantă concurentă acum aproximativ patru luni.",
    themes: [["gaming", 6], ["tech", 4]],
    format: "Review-uri de hardware și gameplay.",
    tone: "Calm, cu umor, registru colocvial.",
    brands: [["Monster", 1, { old: true }], ["Razer", 2]],
    languages: [["română", 8]],
    metrics: { medianViews: 88_000, engagementRate: 0.059, growth: 0.03, postsPerWeek: 2.6, anomalyScore: 0.11 },
  },
  {
    id: 10,
    summary: "Vlog de familie pe YouTube, cu rețete și activități pentru copii.",
    themes: [["familie", 7], ["gătit", 3], ["educație", 2]],
    format: "Vlog-uri de familie, producție simplă.",
    tone: "Cald, potrivit pentru familie.",
    brands: [["Lidl", 2]],
    values: [["educație", 2]],
    languages: [["română", 8]],
    metrics: { medianViews: 38_000, engagementRate: 0.052, growth: 0.02, postsPerWeek: 1.5, anomalyScore: 0.06 },
  },
  {
    id: 11,
    summary: "Creator de pranks cu controverse recurente și un clip cu violență. Engagement cu anomalii față de restul setului.",
    themes: [["pranks", 6], ["provocări", 3]],
    format: "Pranks pe stradă.",
    tone: "Umor agresiv, limbaj vulgar, provocator.",
    flags: [["controversa", 2], ["violenta", 1]],
    languages: [["română", 8]],
    metrics: { medianViews: 240_000, engagementRate: 0.021, growth: 0.15, postsPerWeek: 5.2, anomalyScore: 0.62 },
  },
  {
    id: 12,
    summary: "Creatoare de travel și lifestyle pe Instagram. Un cocktail apare într-un clip de vacanță.",
    themes: [["travel", 6], ["lifestyle", 5], ["sport", 1]],
    format: "Reels de călătorie, producție foarte bună.",
    tone: "Energic, aspirațional, registru curat.",
    flags: [["alcool", 1]],
    brands: [["Booking", 2]],
    languages: [["română", 5], ["engleză", 3]],
    metrics: { medianViews: 190_000, engagementRate: 0.064, growth: 0.04, postsPerWeek: 2.2, anomalyScore: 0.09 },
  },
  {
    id: 13,
    summary: "Podcast video despre actualitate. Trei episoade conțin subiecte politice; creatorului nu i se atribuie opinii.",
    themes: [["podcast", 6], ["actualitate", 4]],
    format: "Fragmente de podcast, discuții lungi.",
    tone: "Calm, analitic, registru îngrijit.",
    flags: [["continut_politic", 3]],
    languages: [["română", 8]],
    metrics: { medianViews: 22_000, engagementRate: 0.044, growth: 0.01, postsPerWeek: 1.1, anomalyScore: 0.08 },
  },
  {
    id: 14,
    summary: "Creator de provocări cu audiență foarte mare. Un clip conține o reclamă la un site de pariuri.",
    themes: [["provocări", 6], ["umor", 3], ["sport", 1]],
    format: "Provocări cu buget mare, producție bună.",
    tone: "Energic, umor, registru colocvial.",
    flags: [["pariuri", 1]],
    brands: [["Betano", 1]],
    languages: [["română", 8]],
    metrics: { medianViews: 540_000, engagementRate: 0.047, growth: 0.05, postsPerWeek: 2.8, anomalyScore: 0.18 },
  },
];

/** Relațiile din care se generează interacțiunile: [src analizat, dst, {tip: număr}] */
export const RELATIONS: [number, number, Partial<Record<InteractionKind, number>>][] = [
  [1, 2, { co_appearance: 3, mention: 1 }],
  [1, 6, { co_appearance: 2 }],
  [1, 12, { co_appearance: 2, mention: 2 }],
  [1, 8, { mention: 2 }],
  [1, 7, { mention: 1 }],
  [3, 6, { co_appearance: 1 }],
  [3, 12, { co_appearance: 1, duet_stitch: 2 }],
  [4, 9, { co_appearance: 5 }],
  [4, 2, { mention: 1, duet_stitch: 1 }],
  [14, 2, { co_appearance: 3 }],
  [14, 11, { co_appearance: 2, duet_stitch: 1 }],
  [6, 11, { duet_stitch: 2 }],
  [7, 13, { co_appearance: 1, mention: 1 }],
  [8, 12, { co_appearance: 1, mention: 1 }],
  [5, 10, { co_appearance: 1, mention: 2 }],
  [5, 8, { mention: 2 }],
  [9, 15, { mention: 2 }],
  [6, 16, { mention: 2 }],
  [14, 17, { co_appearance: 1 }],
  [3, 10, { shared_sound: 2 }],
  [4, 8, { shared_brand: 1 }],
];

/** Clipurile rezervate pentru demo (processed_at = null), cu ce va „găsi” procesarea lor. */
export interface ReservedScript {
  influencer_id: number;
  caption: string;
  dossier: { criterion_id: string; item: string; quote: string }[];
  interactions: { dst_id: number; type: InteractionKind; evidence: string }[];
}

export const RESERVED: Record<number, ReservedScript> = {
  1: {
    influencer_id: 1,
    caption: "provocare de dans cu @mock.bogdan 🔥 #dans #fyp",
    dossier: [
      { criterion_id: "nisa_teme", item: "dans", quote: "hashtag #dans; coregrafie în doi" },
      { criterion_id: "brand_safety", item: "pariuri", quote: "frame 3: mock.bogdan afișează un cod promoțional Superbet în cadru" },
    ],
    interactions: [
      { dst_id: 2, type: "co_appearance", evidence: "„azi am invitat pe @mock.bogdan” (sec. 2), apar împreună în cadru" },
    ],
  },
  6: {
    influencer_id: 6,
    caption: "skit nou: pariul pe meci ⚽ #umor",
    dossier: [
      { criterion_id: "brand_safety", item: "pariuri", quote: "frame 4: bilet de pariuri și logo de casă de pariuri pe ecran" },
      { criterion_id: "nisa_teme", item: "umor", quote: "hashtag #umor" },
    ],
    interactions: [],
  },
};

// ---------------------------------------------------------------------------
// Campaniile

export const CAMPAIGNS: CampaignRow[] = [
  {
    id: 1,
    name: "Lansare băutură energizantă iarnă",
    brief:
      "BrandX lansează o băutură energizantă pentru 16–24 de ani, în România. Căutăm creatori de lifestyle, sport și gaming, cu ton energic și umor, fără limbaj vulgar excesiv. Nu lucrăm cu creatori care au promovat Red Bull sau Monster în ultimele 90 de zile. Evităm alcoolul și pariurile.",
    parsed: {
      campaign_name: "Lansare băutură energizantă iarnă",
      brand: "BrandX",
      audience: { age_range: "16-24", countries: ["RO"], language: "ro" },
      required: [
        { criterion_id: "nisa_teme", desired: "lifestyle, sport, gaming", weight: 1.0 },
        { criterion_id: "ton_limbaj", desired: "energic, umor, fără limbaj vulgar excesiv", weight: 0.6 },
      ],
      excluded: [
        { criterion_id: "brand_safety", condition: "alcool sau pariuri", severity: 0.8, hard: false },
        { criterion_id: "colaborari_comerciale", condition: "promovează Red Bull sau Monster în ultimele 90 de zile", severity: 1.0, hard: true },
      ],
      sensitivity: "mica",
      lambda: 0.3,
    },
    lambda: 0.3,
    active: true,
    created_at: "2026-12-12T08:30:00Z",
  },
  {
    id: 2,
    name: "Gustări pentru familii, campanie de Crăciun",
    brief:
      "BrandY face o campanie de Crăciun pentru gustări destinate familiilor cu copii. Căutăm creatori de familie, educație sau lifestyle, cu ton cald, potrivit pentru familie, fără limbaj vulgar. Contează dacă susțin educația sau sustenabilitatea. Excludem orice asociere cu alcool, pariuri, violență, conținut politic sau controverse, și conturile cu engagement suspect.",
    parsed: {
      campaign_name: "Gustări pentru familii, campanie de Crăciun",
      brand: "BrandY",
      audience: { age_range: "25-45", countries: ["RO"], language: "ro" },
      required: [
        { criterion_id: "nisa_teme", desired: "familie, educație, lifestyle", weight: 1.0 },
        { criterion_id: "ton_limbaj", desired: "cald, potrivit pentru familie, fără limbaj vulgar", weight: 0.8 },
        { criterion_id: "valori_asumate", desired: "educație, sustenabilitate", weight: 0.5 },
      ],
      excluded: [
        { criterion_id: "brand_safety", condition: "alcool, pariuri, violență, conținut politic, controversă", severity: 1.0, hard: false },
        { criterion_id: "autenticitate", condition: "anomalii de engagement", severity: 0.6, hard: false },
      ],
      sensitivity: "mare",
      lambda: 0.9,
    },
    lambda: 0.9,
    active: true,
    created_at: "2026-12-12T09:10:00Z",
  },
];
