CREATE TABLE "alerts" (
	"id" serial PRIMARY KEY NOT NULL,
	"run_id" integer,
	"influencer_id" integer,
	"campaign_id" integer,
	"type" text NOT NULL,
	"severity" text NOT NULL,
	"title" text NOT NULL,
	"details" jsonb NOT NULL,
	"video_ids" text[] DEFAULT '{}',
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "campaign_scores" (
	"campaign_id" integer,
	"influencer_id" integer,
	"fit" real NOT NULL,
	"risk" real NOT NULL,
	"penalty" real NOT NULL,
	"score" real NOT NULL,
	"explanation" jsonb NOT NULL,
	CONSTRAINT "campaign_scores_campaign_id_influencer_id_pk" PRIMARY KEY("campaign_id","influencer_id")
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"brief" text NOT NULL,
	"parsed" jsonb NOT NULL,
	"lambda" real NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clip_searches" (
	"id" serial PRIMARY KEY NOT NULL,
	"influencer_id" integer,
	"custom_criterion_id" integer,
	"question" text NOT NULL,
	"status" text NOT NULL,
	"searched_as" text NOT NULL,
	"answer" text NOT NULL,
	"clips_searched" integer NOT NULL,
	"matches" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "condition_checks" (
	"condition_key" text NOT NULL,
	"video_id" text,
	"matched" boolean NOT NULL,
	"quote" text,
	"evidence_type" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "condition_checks_condition_key_video_id_pk" PRIMARY KEY("condition_key","video_id")
);
--> statement-breakpoint
CREATE TABLE "criteria" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"question" text NOT NULL,
	"type" text NOT NULL,
	"source" text NOT NULL,
	"default_weight" real DEFAULT 1 NOT NULL,
	"is_risk" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "custom_criteria" (
	"id" serial PRIMARY KEY NOT NULL,
	"influencer_id" integer,
	"question" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dossier_entries" (
	"influencer_id" integer,
	"criterion_id" text,
	"status" text NOT NULL,
	"summary" text,
	"value" jsonb,
	"confidence" real DEFAULT 0 NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dossier_entries_influencer_id_criterion_id_pk" PRIMARY KEY("influencer_id","criterion_id")
);
--> statement-breakpoint
CREATE TABLE "edges" (
	"src_id" integer,
	"dst_id" integer,
	"weight" real NOT NULL,
	"affinity" real DEFAULT 0 NOT NULL,
	"breakdown" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "edges_src_id_dst_id_pk" PRIMARY KEY("src_id","dst_id")
);
--> statement-breakpoint
CREATE TABLE "influencer_profiles" (
	"influencer_id" integer PRIMARY KEY NOT NULL,
	"sentences" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"based_on" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "influencer_snapshots" (
	"influencer_id" integer,
	"run_id" integer,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"followers" bigint,
	"total_likes" bigint,
	"video_count" integer,
	CONSTRAINT "influencer_snapshots_influencer_id_taken_at_pk" PRIMARY KEY("influencer_id","taken_at")
);
--> statement-breakpoint
CREATE TABLE "influencers" (
	"id" serial PRIMARY KEY NOT NULL,
	"handle" text NOT NULL,
	"platform" text NOT NULL,
	"display_name" text,
	"in_roster" boolean DEFAULT false NOT NULL,
	"is_analyzed" boolean DEFAULT false NOT NULL,
	"followers" bigint,
	"aliases" text[] DEFAULT '{}'
);
--> statement-breakpoint
CREATE TABLE "ingest_rejects" (
	"video_id" text NOT NULL,
	"stage" text NOT NULL,
	"reason" text NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"first_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "ingest_rejects_video_id_stage_pk" PRIMARY KEY("video_id","stage")
);
--> statement-breakpoint
CREATE TABLE "interactions" (
	"id" serial PRIMARY KEY NOT NULL,
	"video_id" text,
	"src_id" integer,
	"dst_id" integer,
	"type" text NOT NULL,
	"source" text NOT NULL,
	"match_method" text NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"evidence_text" text
);
--> statement-breakpoint
CREATE TABLE "monitoring_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"trigger" text NOT NULL,
	"status" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"accounts_checked" integer DEFAULT 0 NOT NULL,
	"new_videos" integer DEFAULT 0 NOT NULL,
	"alerts_created" integer DEFAULT 0 NOT NULL,
	"report_md" text,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "videos" (
	"id" text PRIMARY KEY NOT NULL,
	"influencer_id" integer,
	"platform" text NOT NULL,
	"url" text NOT NULL,
	"posted_at" timestamp with time zone NOT NULL,
	"caption" text,
	"hashtags" text[] DEFAULT '{}',
	"mentions" text[] DEFAULT '{}',
	"sound_id" text,
	"sound_title" text,
	"sound_key" text,
	"collab_handles" text[] DEFAULT '{}',
	"duet_of" text,
	"stitch_of" text,
	"metrics" jsonb NOT NULL,
	"transcript" text,
	"top_comments" jsonb DEFAULT '[]'::jsonb,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_run_id_monitoring_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."monitoring_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_scores" ADD CONSTRAINT "campaign_scores_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_scores" ADD CONSTRAINT "campaign_scores_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clip_searches" ADD CONSTRAINT "clip_searches_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clip_searches" ADD CONSTRAINT "clip_searches_custom_criterion_id_custom_criteria_id_fk" FOREIGN KEY ("custom_criterion_id") REFERENCES "public"."custom_criteria"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "condition_checks" ADD CONSTRAINT "condition_checks_video_id_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."videos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_criteria" ADD CONSTRAINT "custom_criteria_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dossier_entries" ADD CONSTRAINT "dossier_entries_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dossier_entries" ADD CONSTRAINT "dossier_entries_criterion_id_criteria_id_fk" FOREIGN KEY ("criterion_id") REFERENCES "public"."criteria"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edges" ADD CONSTRAINT "edges_src_id_influencers_id_fk" FOREIGN KEY ("src_id") REFERENCES "public"."influencers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edges" ADD CONSTRAINT "edges_dst_id_influencers_id_fk" FOREIGN KEY ("dst_id") REFERENCES "public"."influencers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "influencer_profiles" ADD CONSTRAINT "influencer_profiles_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "influencer_snapshots" ADD CONSTRAINT "influencer_snapshots_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "influencer_snapshots" ADD CONSTRAINT "influencer_snapshots_run_id_monitoring_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."monitoring_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interactions" ADD CONSTRAINT "interactions_video_id_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."videos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interactions" ADD CONSTRAINT "interactions_src_id_influencers_id_fk" FOREIGN KEY ("src_id") REFERENCES "public"."influencers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interactions" ADD CONSTRAINT "interactions_dst_id_influencers_id_fk" FOREIGN KEY ("dst_id") REFERENCES "public"."influencers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "videos" ADD CONSTRAINT "videos_influencer_id_influencers_id_fk" FOREIGN KEY ("influencer_id") REFERENCES "public"."influencers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "influencers_platform_handle" ON "influencers" USING btree ("platform","handle");--> statement-breakpoint
CREATE UNIQUE INDEX "interactions_proximity" ON "interactions" USING btree ("video_id","src_id","dst_id") WHERE "interactions"."type" IN ('co_appearance', 'duet_stitch', 'mention');--> statement-breakpoint
CREATE UNIQUE INDEX "interactions_affinity" ON "interactions" USING btree ("video_id","src_id","dst_id","type") WHERE "interactions"."type" IN ('shared_sound', 'shared_brand');--> statement-breakpoint
CREATE INDEX "videos_influencer_posted" ON "videos" USING btree ("influencer_id","posted_at");