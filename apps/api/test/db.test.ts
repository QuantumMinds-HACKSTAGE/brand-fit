import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config";
import { openTestDb, type DbHandle } from "../src/db/client";
import { influencers, interactions, videos } from "../src/db/schema";

let h: DbHandle;

beforeAll(async () => {
  h = await openTestDb();
});
afterAll(async () => {
  await h.close();
});

describe("migrations", () => {
  it("create every table from doc/02", async () => {
    const r = await h.db.execute<{ table_name: string }>(
      sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`,
    );
    const names = (r as unknown as { rows: { table_name: string }[] }).rows.map((x) => x.table_name);
    expect(names).toEqual(
      [
        "alerts",
        "campaign_scores",
        "campaigns",
        "clip_searches",
        "condition_checks",
        "criteria",
        "custom_criteria",
        "dossier_entries",
        "edges",
        "influencer_profiles",
        "influencer_snapshots",
        "influencers",
        "ingest_rejects",
        "interactions",
        "monitoring_runs",
        "videos",
      ].sort(),
    );
  });

  it("can run twice without changing anything", async () => {
    await expect(h.migrate()).resolves.toBeUndefined();
  });
});

describe("interactions unique indexes (problems.md, 17)", () => {
  let a: number;
  let b: number;

  beforeAll(async () => {
    [{ id: a }, { id: b }] = await h.db
      .insert(influencers)
      .values([
        { handle: "mock.ana", platform: "tiktok", isAnalyzed: true },
        { handle: "mock.bogdan", platform: "tiktok", isAnalyzed: true },
      ])
      .returning({ id: influencers.id });
    await h.db.insert(videos).values({
      id: "730100001",
      influencerId: a,
      platform: "tiktok",
      url: "https://www.tiktok.com/@mock.ana/video/730100001",
      postedAt: "2026-12-01T10:00:00Z",
      metrics: { views: 100, likes: 10, comments: 1, shares: 0 },
    });
  });

  const row = (type: string) => ({
    videoId: "730100001",
    srcId: a,
    dstId: b,
    type,
    source: "metadata",
    matchMethod: "display_name",
    ts: "2026-12-01T10:00:00Z",
  });

  it("allow one proximity per clip and pair", async () => {
    await h.db.insert(interactions).values(row("mention"));
    await expect(h.db.insert(interactions).values(row("co_appearance"))).rejects.toThrow();
  });

  it("count affinity separately, once per type", async () => {
    await h.db.insert(interactions).values(row("shared_sound"));
    await expect(h.db.insert(interactions).values(row("shared_sound"))).rejects.toThrow();
    await expect(h.db.insert(interactions).values(row("shared_brand"))).resolves.toBeDefined();
  });

  it("allow the opposite direction from the same clip", async () => {
    await expect(h.db.insert(interactions).values({ ...row("mention"), srcId: b, dstId: a })).resolves.toBeDefined();
  });
});

describe("config", () => {
  it("defaults to a local PGlite folder", () => {
    expect(loadConfig({}).DATABASE_URL).toBe("pglite:./.pglite");
  });

  it("rejects an unknown database URL with a readable message", () => {
    expect(() => loadConfig({ DATABASE_URL: "mysql://x" })).toThrow(/DATABASE_URL/);
  });
});
