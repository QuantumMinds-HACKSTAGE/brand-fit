// Drizzle tables, written from the SQL in doc/02-contracte-api-si-date.md. Change 02 first, then this file,
// then run `pnpm --filter @brand-fit/api db:generate` to create the migration.

import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: "string" });

export const influencers = pgTable(
  "influencers",
  {
    id: serial("id").primaryKey(),
    handle: text("handle").notNull(),
    platform: text("platform").notNull(), // tiktok | instagram | youtube
    displayName: text("display_name"),
    inRoster: boolean("in_roster").notNull().default(false), // chosen by the platform's users, never inferred
    isAnalyzed: boolean("is_analyzed").notNull().default(false),
    followers: bigint("followers", { mode: "number" }),
    aliases: text("aliases").array().default(sql`'{}'`), // confirmed by a person (seeds-draft.csv)
  },
  (t) => [uniqueIndex("influencers_platform_handle").on(t.platform, t.handle)],
);

export interface VideoMetrics {
  views: number;
  likes: number;
  comments: number;
  shares: number;
  saves?: number;
}

export interface TopComment {
  text: string;
  likes: number;
}

export const videos = pgTable(
  "videos",
  {
    id: text("id").primaryKey(), // the platform's id
    influencerId: integer("influencer_id").references(() => influencers.id),
    platform: text("platform").notNull(),
    url: text("url").notNull(),
    postedAt: tstz("posted_at").notNull(),
    caption: text("caption"),
    hashtags: text("hashtags").array().default(sql`'{}'`),
    mentions: text("mentions").array().default(sql`'{}'`), // text after @; on TikTok usually the display name
    soundId: text("sound_id"),
    soundTitle: text("sound_title"),
    soundKey: text("sound_key"), // normalized title + artist
    collabHandles: text("collab_handles").array().default(sql`'{}'`),
    duetOf: text("duet_of"),
    stitchOf: text("stitch_of"),
    metrics: jsonb("metrics").$type<VideoMetrics>().notNull(),
    transcript: text("transcript"),
    topComments: jsonb("top_comments").$type<TopComment[]>().default([]),
    processedAt: tstz("processed_at"), // null = not processed (reserved for the live demo)
  },
  (t) => [index("videos_influencer_posted").on(t.influencerId, t.postedAt)],
);

export const criteria = pgTable("criteria", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  question: text("question").notNull(),
  type: text("type").notNull(), // text | scale | list
  source: text("source").notNull(), // llm | computed
  defaultWeight: real("default_weight").notNull().default(1),
  isRisk: boolean("is_risk").notNull().default(false),
});

export type EvidenceType = "reclama_marcata" | "mentiune_explicita" | "frame" | "ambiguu";

export interface EvidenceRow {
  video_id: string;
  item: string | null;
  quote: string;
  evidence_type: EvidenceType;
  posted_at: string;
}

export const dossierEntries = pgTable(
  "dossier_entries",
  {
    influencerId: integer("influencer_id").references(() => influencers.id),
    criterionId: text("criterion_id").references(() => criteria.id),
    status: text("status").notNull(), // are_informatii | fara_informatii
    summary: text("summary"),
    value: jsonb("value"),
    confidence: real("confidence").notNull().default(0),
    evidence: jsonb("evidence").$type<EvidenceRow[]>().notNull().default([]),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.influencerId, t.criterionId] })],
);

export interface ProfileSentence {
  theme: "vorbire" | "teme" | "formate" | "campanii" | "audienta" | "muzica_limba";
  text: string;
  video_ids: string[];
}

export const influencerProfiles = pgTable("influencer_profiles", {
  influencerId: integer("influencer_id")
    .primaryKey()
    .references(() => influencers.id),
  sentences: jsonb("sentences").$type<ProfileSentence[]>().notNull().default([]),
  basedOn: tstz("based_on").notNull(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
});

export const interactions = pgTable(
  "interactions",
  {
    id: serial("id").primaryKey(),
    videoId: text("video_id").references(() => videos.id),
    srcId: integer("src_id").references(() => influencers.id),
    dstId: integer("dst_id").references(() => influencers.id),
    type: text("type").notNull(), // co_appearance | duet_stitch | mention | shared_sound | shared_brand
    source: text("source").notNull(), // metadata | llm
    matchMethod: text("match_method").notNull(), // handle | display_name | alias
    ts: tstz("ts").notNull(),
    evidenceText: text("evidence_text"),
  },
  (t) => [
    // one proximity per clip and directed pair (problems.md, 17); affinity is counted separately
    uniqueIndex("interactions_proximity")
      .on(t.videoId, t.srcId, t.dstId)
      .where(sql`${t.type} IN ('co_appearance', 'duet_stitch', 'mention')`),
    uniqueIndex("interactions_affinity")
      .on(t.videoId, t.srcId, t.dstId, t.type)
      .where(sql`${t.type} IN ('shared_sound', 'shared_brand')`),
  ],
);

export const edges = pgTable(
  "edges",
  {
    srcId: integer("src_id").references(() => influencers.id), // src_id < dst_id, undirected
    dstId: integer("dst_id").references(() => influencers.id),
    weight: real("weight").notNull(),
    affinity: real("affinity").notNull().default(0),
    breakdown: jsonb("breakdown").$type<Record<string, number>>().notNull(),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.srcId, t.dstId] })],
);

export const campaigns = pgTable("campaigns", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  brief: text("brief").notNull(),
  parsed: jsonb("parsed").notNull(),
  lambda: real("lambda").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: tstz("created_at").notNull().defaultNow(),
});

export const campaignScores = pgTable(
  "campaign_scores",
  {
    campaignId: integer("campaign_id").references(() => campaigns.id),
    influencerId: integer("influencer_id").references(() => influencers.id),
    fit: real("fit").notNull(),
    risk: real("risk").notNull(),
    penalty: real("penalty").notNull(),
    score: real("score").notNull(),
    explanation: jsonb("explanation").notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.influencerId] })],
);

export const monitoringRuns = pgTable("monitoring_runs", {
  id: serial("id").primaryKey(),
  trigger: text("trigger").notNull(),
  status: text("status").notNull(),
  startedAt: tstz("started_at").notNull().defaultNow(),
  finishedAt: tstz("finished_at"),
  accountsChecked: integer("accounts_checked").notNull().default(0),
  newVideos: integer("new_videos").notNull().default(0),
  alertsCreated: integer("alerts_created").notNull().default(0),
  reportMd: text("report_md"),
  errors: jsonb("errors").notNull().default([]),
});

export const influencerSnapshots = pgTable(
  "influencer_snapshots",
  {
    influencerId: integer("influencer_id").references(() => influencers.id),
    runId: integer("run_id").references(() => monitoringRuns.id),
    takenAt: tstz("taken_at").notNull().defaultNow(),
    followers: bigint("followers", { mode: "number" }),
    totalLikes: bigint("total_likes", { mode: "number" }),
    videoCount: integer("video_count"),
  },
  (t) => [primaryKey({ columns: [t.influencerId, t.takenAt] })],
);

export const alerts = pgTable("alerts", {
  id: serial("id").primaryKey(),
  runId: integer("run_id").references(() => monitoringRuns.id),
  influencerId: integer("influencer_id").references(() => influencers.id),
  campaignId: integer("campaign_id").references(() => campaigns.id),
  type: text("type").notNull(),
  severity: text("severity").notNull(),
  title: text("title").notNull(),
  details: jsonb("details").notNull(),
  videoIds: text("video_ids").array().default(sql`'{}'`),
  createdAt: tstz("created_at").notNull().defaultNow(),
  readAt: tstz("read_at"),
});

export const customCriteria = pgTable("custom_criteria", {
  id: serial("id").primaryKey(),
  influencerId: integer("influencer_id").references(() => influencers.id),
  question: text("question").notNull(),
  createdAt: tstz("created_at").notNull().defaultNow(),
});

export const clipSearches = pgTable("clip_searches", {
  id: serial("id").primaryKey(),
  influencerId: integer("influencer_id").references(() => influencers.id),
  customCriterionId: integer("custom_criterion_id").references(() => customCriteria.id),
  question: text("question").notNull(),
  status: text("status").notNull(),
  searchedAs: text("searched_as").notNull(),
  answer: text("answer").notNull(),
  clipsSearched: integer("clips_searched").notNull(),
  matches: jsonb("matches").notNull().default([]),
  createdAt: tstz("created_at").notNull().defaultNow(),
});

export const conditionChecks = pgTable(
  "condition_checks",
  {
    conditionKey: text("condition_key").notNull(),
    videoId: text("video_id").references(() => videos.id),
    matched: boolean("matched").notNull(),
    quote: text("quote"),
    evidenceType: text("evidence_type"),
    checkedAt: tstz("checked_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.conditionKey, t.videoId] })],
);

export interface RejectDetail {
  field?: string;
  expected?: string;
  [key: string]: unknown;
}

export const ingestRejects = pgTable(
  "ingest_rejects",
  {
    videoId: text("video_id").notNull(), // source file name without extension
    stage: text("stage").notNull(), // meta | transcript | detections | comments | package | load | dossier
    reason: text("reason").notNull(),
    detail: jsonb("detail").$type<RejectDetail>().notNull().default({}),
    firstSeen: tstz("first_seen").notNull().defaultNow(),
    lastSeen: tstz("last_seen").notNull().defaultNow(),
    resolvedAt: tstz("resolved_at"),
  },
  (t) => [primaryKey({ columns: [t.videoId, t.stage] })],
);
