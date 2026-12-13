// Scorarea prototipului pe date sintetice: nișa se potrivește după numărul de clipuri pe temă, nu după cuvinte la întâmplare.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ParsedBrief } from "@brand-fit/shared";
import { describe, expect, it } from "vitest";

const themes: Record<string, { name: string; count: number }[] | null> = {
  bucatar: [{ name: "mâncare și gătit", count: 30 }, { name: "umor", count: 10 }],
  // „viața de creator” prindea „creator de food” la potrivirea pe cuvinte
  vlogger: [{ name: "viața de creator", count: 20 }, { name: "mâncare și gătit", count: 1 }],
  gamer: [{ name: "gaming", count: 25 }, { name: "tehnologie", count: 5 }],
  fara_dosar: null,
};
const handles = Object.keys(themes);

// un snapshot minim, ca store.ts să nu încarce datele locale
const dir = mkdtempSync(join(tmpdir(), "proto-"));
writeFileSync(join(dir, "influencers.json"), JSON.stringify(handles.map((handle, k) => ({ id: 1 + k, handle, platform: "tiktok", display_name: null, in_roster: true, followers: 1000, aliases: [] }))));
// un clip în care un cuvânt-cheie de alcool apare fără să fie confirmat de model sau de un om
writeFileSync(join(dir, "videos.json"), JSON.stringify([{ id: "v1", influencer_id: 1, url: "", posted_at: new Date().toISOString(), duration_s: 30, caption: "Noroc! Bem o bere rece după gătit", sound_title: null, sound_author: null, metrics: { views: 1000 }, top_comments: [], deleted_at: null }]));
process.env.PROTO_DATA = dir;
process.env.PROTO_LLM = "off";
const { db, entryOf } = await import("../src/proto/store");
const { scoreCampaign } = await import("../src/proto/scoring");

handles.forEach((handle, k) => {
  const items = themes[handle];
  if (!items) return; // rămâne „fara_informatii”, cum îl creează store.ts
  Object.assign(entryOf(1 + k, "nisa_teme")!, {
    status: "are_informatii",
    summary: items.map((i) => `${i.name} (${i.count} clipuri)`).join("; "),
    value: { items },
  });
});

const rank = (desired: string, included?: number[], excluded: ParsedBrief["excluded"] = []) => {
  const parsed: ParsedBrief = { campaign_name: "t", brand: null, audience: { age_range: null, countries: ["RO"], language: "ro" }, required: [{ criterion_id: "nisa_teme", desired, weight: 1 }], excluded, sensitivity: "medie", lambda: 0.6 };
  const rows = scoreCampaign({ id: 1, name: "t", brief: desired, parsed, lambda: 0.6, active: true, created_at: "2026-12-13T00:00:00Z", included_influencers: included });
  return rows.map((r) => ({ handle: db.influencers.find((i) => i.id === r.influencer_id)!.handle, match: r.explanation.fit_breakdown[0].match, unverified: r.unverified, risk: r.risk, own: r.explanation.own_risk }));
};

describe("scoreCampaign: nișa după clipuri", () => {
  it("un brief de food pune primul creatorul cu cele mai multe clipuri de mâncare, și în engleză", () => {
    for (const desired of ["creator de food: rețete, gătit, review-uri de restaurante", "food, snacks"]) {
      const r = rank(desired);
      expect(r[0].handle).toBe("bucatar");
      expect(r[0].match).toBeGreaterThan(0.8);
      // un singur clip din 21 pe temă nu e nici măcar o nișă secundară: nu intră în clasament
      expect(r.map((x) => x.handle)).not.toContain("vlogger");
    }
  });

  it("clasamentul se schimbă cu brief-ul", () => {
    expect(rank("gaming, periferice")[0].handle).toBe("gamer");
    expect(rank("gaming, periferice").map((x) => x.handle)).not.toContain("bucatar");
  });

  it("creatorii fără nimic pe nișă (și cei fără dosar) nu intră în clasament", () => {
    expect(rank("mâncare și gătit").map((x) => x.handle)).toEqual(["bucatar"]);
  });

  it("o listă aleasă de un om rămâne întreagă, cu cei fără dosar marcați neverificat", () => {
    const r = rank("mâncare și gătit", [1, 2, 3, 4]);
    expect(r).toHaveLength(4);
    expect(r.find((x) => x.handle === "fara_dosar")!.unverified).toEqual(["nisa_teme"]);
  });

  it("un cuvânt-cheie neconfirmat („bere”) nu e dovadă: fără risc și fără avertisment", () => {
    const r = rank("mâncare și gătit", undefined, [{ criterion_id: null, condition: "alcool la volan", severity: 1, hard: true }]);
    const b = r.find((x) => x.handle === "bucatar")!;
    expect(b.risk).toBe(0);
    expect(b.own).toBeNull();
  });
});
