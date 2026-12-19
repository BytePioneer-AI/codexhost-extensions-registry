import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  applyFeaturedPlan,
  parseFeaturedHistoryFromGitPatch,
  planFeaturedRotation,
  renderRotationPrBody,
  renderRotationPrTitle,
} from "./propose-featured-rotation.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-12T02:00:00Z");

function makeEntry(overrides) {
  const id = overrides.id ?? "sample-ext";
  return {
    id,
    version: "1.0.0",
    name: { en: id, "zh-CN": `插件 ${id}` },
    description: { en: `Desc for ${id}`, "zh-CN": `${id} 简介` },
    author: overrides.author ?? `author-${id}`,
    repository: `https://github.com/example/${id}`,
    categories: overrides.categories ?? ["tools"],
    targets: overrides.targets ?? ["desktop", "web"],
    apis: overrides.apis ?? { page: 1, web: 1 },
    icon: "https://example.com/icon.png",
    screenshots: ["https://example.com/shot.png"],
    downloads: 120,
    downloads7d: 80,
    likes: 4,
    stars: 2,
    publishedAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-10T00:00:00Z",
    featured: false,
    allowChildProcess: false,
    ...overrides,
  };
}

test("parseFeaturedHistoryFromGitPatch tracks latest featured & unfeatured transitions and ignores comma-only diffs", () => {
  const patch = [
    "COMMIT aaa 2026-12-10T10:00:00Z",
    "diff --git a/sources/keep-me.json b/sources/keep-me.json",
    '-  "featured": true',
    '+  "featured": true,',
    '+  "featuredOrder": 2',
    "diff --git a/sources/new-feat.json b/sources/new-feat.json",
    '+  "featured": true,',
    "diff --git a/sources/old-feat.json b/sources/old-feat.json",
    '-  "featured": true,',
    "COMMIT bbb 2026-12-05T10:00:00Z",
    "diff --git a/sources/keep-me.json b/sources/keep-me.json",
    '+  "featured": true',
    "diff --git a/sources/old-feat.json b/sources/old-feat.json",
    '+  "featured": true,',
  ].join("\n");

  const history = parseFeaturedHistoryFromGitPatch(patch);
  assert.equal(history.get("keep-me")?.lastFeaturedAtMs, Date.parse("2026-12-05T10:00:00Z"));
  assert.equal(history.get("keep-me")?.lastUnfeaturedAtMs, null);
  assert.equal(history.get("new-feat")?.lastFeaturedAtMs, Date.parse("2026-12-10T10:00:00Z"));
  assert.equal(history.get("old-feat")?.lastUnfeaturedAtMs, Date.parse("2026-12-10T10:00:00Z"));
  assert.equal(history.get("old-feat")?.lastFeaturedAtMs, Date.parse("2026-12-05T10:00:00Z"));
});

test("planFeaturedRotation respects anchor vs rolling tenure, cooldown, missing screenshots, and diversity", () => {
  const entries = [
    // Current 6 featured
    makeEntry({ id: "anchor-0", featured: true, featuredOrder: 0, categories: ["workflow"], author: "a0" }),
    makeEntry({ id: "anchor-1", featured: true, featuredOrder: 1, categories: ["tools"], author: "a1" }),
    makeEntry({ id: "roll-2", featured: true, featuredOrder: 2, categories: ["interface"], author: "a2" }),
    makeEntry({ id: "roll-3", featured: true, featuredOrder: 3, categories: ["appearance"], author: "a3" }),
    makeEntry({ id: "roll-4", featured: true, featuredOrder: 4, categories: ["integrations"], author: "a4" }),
    makeEntry({ id: "roll-5", featured: true, featuredOrder: 5, categories: ["analytics"], author: "a5" }),
    // Candidates
    makeEntry({ id: "cooling-down", downloads7d: 500, likes: 20, categories: ["tools"], author: "c0" }),
    makeEntry({ id: "no-shot", downloads7d: 600, likes: 30, screenshots: [], author: "c1" }),
    makeEntry({ id: "stale-ext", downloads7d: 400, likes: 15, publishedAt: "2026-08-01T00:00:00Z", updatedAt: "2026-08-05T00:00:00Z", author: "c2" }),
    makeEntry({ id: "winner-1", downloads7d: 260, likes: 8, categories: ["interface"], author: "c3" }),
    makeEntry({ id: "winner-2", downloads7d: 180, likes: 6, categories: ["appearance"], author: "c4" }),
    makeEntry({ id: "same-author-as-anchor", downloads7d: 250, likes: 7, categories: ["tools"], author: "a0" }),
  ];

  const entriesMap = new Map(entries.map((e) => [e.id, e]));
  const historyMap = new Map([
    // anchor-0 has 5 days (< 7d anchor minimum), so NOT eligible yet
    ["anchor-0", { lastFeaturedAtMs: NOW - 5 * DAY_MS, lastUnfeaturedAtMs: null }],
    // anchor-1 has 8 days (>= 7d anchor minimum)
    ["anchor-1", { lastFeaturedAtMs: NOW - 8 * DAY_MS, lastUnfeaturedAtMs: null }],
    // roll-2 and roll-3 have 4 days (>= 3d rolling minimum) -> should graduate first
    ["roll-2", { lastFeaturedAtMs: NOW - 4 * DAY_MS, lastUnfeaturedAtMs: null }],
    ["roll-3", { lastFeaturedAtMs: NOW - 4 * DAY_MS, lastUnfeaturedAtMs: null }],
    // roll-4 and roll-5 only 1 day -> too new to graduate
    ["roll-4", { lastFeaturedAtMs: NOW - 1 * DAY_MS, lastUnfeaturedAtMs: null }],
    ["roll-5", { lastFeaturedAtMs: NOW - 1 * DAY_MS, lastUnfeaturedAtMs: null }],
    // cooling-down was unfeatured 5 days ago (< 14d cooldown)
    ["cooling-down", { lastFeaturedAtMs: NOW - 20 * DAY_MS, lastUnfeaturedAtMs: NOW - 5 * DAY_MS }],
  ]);

  const plan = planFeaturedRotation({ entriesMap, historyMap, nowMs: NOW });

  assert.equal(plan.changed, true);
  assert.deepEqual(
    plan.graduated.map((g) => g.entry.id),
    ["roll-2", "roll-3"],
  );
  assert.deepEqual(
    plan.incoming.map((i) => ({ id: i.entry.id, order: i.order })),
    [
      { id: "winner-1", order: 2 },
      { id: "winner-2", order: 3 },
    ],
  );
  assert.equal(renderRotationPrTitle(plan), "chore(featured): rotate roll-2, roll-3 -> winner-1, winner-2");
  const body = renderRotationPrBody(plan, { nowIso: new Date(NOW).toISOString() });
  assert.match(body, /winner-1/);
  assert.match(body, /https:\/\/example\.com\/shot\.png/);
});

test("planFeaturedRotation returns changed=false when all featured slots are younger than min tenure", () => {
  const entries = [0, 1, 2, 3, 4, 5].map((i) =>
    makeEntry({ id: `f-${i}`, featured: true, featuredOrder: i, author: `a-${i}` }),
  );
  entries.push(makeEntry({ id: "cand-1", downloads7d: 300, likes: 10 }));

  const entriesMap = new Map(entries.map((e) => [e.id, e]));
  const historyMap = new Map(
    [0, 1, 2, 3, 4, 5].map((i) => [`f-${i}`, { lastFeaturedAtMs: NOW - 1 * DAY_MS, lastUnfeaturedAtMs: null }]),
  );

  const plan = planFeaturedRotation({ entriesMap, historyMap, nowMs: NOW });
  assert.equal(plan.changed, false);
  assert.equal(plan.graduated.length, 0);
  assert.equal(plan.incoming.length, 0);
});

test("applyFeaturedPlan updates only graduated and incoming source files in place", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "featured-rot-"));
  const sourcesDir = path.join(tmpDir, "sources");
  fs.mkdirSync(sourcesDir, { recursive: true });

  const writeSrc = (obj) => {
    const p = path.join(sourcesDir, `${obj.id}.json`);
    fs.writeFileSync(p, `${JSON.stringify(obj, null, 2)}\n`, "utf8");
    return { ...obj, _file: `sources/${obj.id}.json`, _fullPath: p };
  };

  const sourcesMap = new Map([
    ["keep", writeSrc({ id: "keep", repository: "https://github.com/a/keep", trustTier: "community", featured: true, featuredOrder: 0 })],
    ["out", writeSrc({ id: "out", repository: "https://github.com/a/out", trustTier: "community", featured: true, featuredOrder: 2 })],
    ["in", writeSrc({ id: "in", repository: "https://github.com/a/in", trustTier: "community" })],
  ]);

  const touched = applyFeaturedPlan(sourcesMap, {
    graduated: [{ entry: { id: "out" }, order: 2 }],
    incoming: [{ entry: { id: "in" }, order: 2 }],
  });

  assert.deepEqual(touched, ["sources/in.json", "sources/out.json"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(sourcesDir, "out.json"), "utf8")), {
    id: "out",
    repository: "https://github.com/a/out",
    trustTier: "community",
  });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(sourcesDir, "in.json"), "utf8")), {
    id: "in",
    repository: "https://github.com/a/in",
    trustTier: "community",
    featured: true,
    featuredOrder: 2,
  });
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("planFeaturedRotation excludes archived extensions from featured slots, incoming candidates, and runner-ups", () => {
  const entries = [
    makeEntry({ id: "anchor-0", featured: true, featuredOrder: 0, author: "a0" }),
    makeEntry({ id: "anchor-1", featured: true, featuredOrder: 1, author: "a1" }),
    makeEntry({ id: "roll-2", featured: true, featuredOrder: 2, author: "a2" }),
    makeEntry({ id: "roll-3", featured: true, featuredOrder: 3, author: "a3" }),
    makeEntry({
      id: "archived-featured",
      featured: true,
      featuredOrder: 4,
      author: "a4",
      archived: true,
    }),
    makeEntry({
      id: "archived-popular",
      downloads7d: 9999,
      likes: 100,
      author: "c-arch",
      archived: true,
    }),
    makeEntry({ id: "winner-1", downloads7d: 120, likes: 4, categories: ["workflow"], author: "c1" }),
    makeEntry({ id: "winner-2", downloads7d: 90, likes: 3, categories: ["interface"], author: "c2" }),
  ];

  const entriesMap = new Map(entries.map((e) => [e.id, e]));
  const historyMap = new Map([
    ["anchor-0", { lastFeaturedAtMs: NOW - 2 * DAY_MS, lastUnfeaturedAtMs: null }],
    ["anchor-1", { lastFeaturedAtMs: NOW - 2 * DAY_MS, lastUnfeaturedAtMs: null }],
    ["roll-2", { lastFeaturedAtMs: NOW - 4 * DAY_MS, lastUnfeaturedAtMs: null }],
    ["roll-3", { lastFeaturedAtMs: NOW - 2 * DAY_MS, lastUnfeaturedAtMs: null }],
  ]);

  const plan = planFeaturedRotation({ entriesMap, historyMap, nowMs: NOW });
  const nextIds = plan.nextFeatured.map((item) => item.entry.id);
  const runnerUpIds = plan.runnerUps.map((item) => item.entry.id);

  assert.equal(nextIds.includes("archived-featured"), false);
  assert.equal(nextIds.includes("archived-popular"), false);
  assert.equal(runnerUpIds.includes("archived-popular"), false);
  assert.equal(plan.incoming.some((i) => i.entry.id === "winner-1"), true);
});

test("planFeaturedRotation never graduates featuredPinned slots and retires weaker rolling slots first on tenure tie", () => {
  const entries = [
    makeEntry({ id: "pin-0", featured: true, featuredOrder: 0, featuredPinned: true, downloads7d: 50, likes: 2, author: "p0" }),
    makeEntry({ id: "pin-1", featured: true, featuredOrder: 1, featuredPinned: true, downloads7d: 40, likes: 1, author: "p1" }),
    makeEntry({ id: "pin-2", featured: true, featuredOrder: 2, featuredPinned: true, downloads7d: 30, likes: 1, author: "p2" }),
    makeEntry({ id: "roll-strong", featured: true, featuredOrder: 3, downloads7d: 280, likes: 18, author: "r1" }),
    makeEntry({ id: "roll-weak", featured: true, featuredOrder: 4, downloads7d: 25, likes: 1, author: "r2" }),
    makeEntry({ id: "roll-mid", featured: true, featuredOrder: 5, downloads7d: 90, likes: 6, author: "r3" }),
    makeEntry({ id: "cand-1", downloads7d: 220, likes: 12, categories: ["analytics"], author: "c1" }),
    makeEntry({ id: "cand-2", downloads7d: 180, likes: 10, categories: ["appearance"], author: "c2" }),
  ];

  const entriesMap = new Map(entries.map((e) => [e.id, e]));
  const historyMap = new Map([
    ["pin-0", { lastFeaturedAtMs: NOW - 60 * DAY_MS, lastUnfeaturedAtMs: null }],
    ["pin-1", { lastFeaturedAtMs: NOW - 60 * DAY_MS, lastUnfeaturedAtMs: null }],
    ["pin-2", { lastFeaturedAtMs: NOW - 60 * DAY_MS, lastUnfeaturedAtMs: null }],
    ["roll-strong", { lastFeaturedAtMs: NOW - 5 * DAY_MS, lastUnfeaturedAtMs: null }],
    ["roll-weak", { lastFeaturedAtMs: NOW - 5 * DAY_MS, lastUnfeaturedAtMs: null }],
    ["roll-mid", { lastFeaturedAtMs: NOW - 5 * DAY_MS, lastUnfeaturedAtMs: null }],
  ]);

  const plan = planFeaturedRotation({ entriesMap, historyMap, nowMs: NOW });

  assert.deepEqual(
    plan.graduated.map((g) => g.entry.id),
    ["roll-weak", "roll-mid"],
  );
  const keptIds = new Set(plan.kept.map((k) => k.entry.id));
  assert.equal(keptIds.has("pin-0"), true);
  assert.equal(keptIds.has("pin-1"), true);
  assert.equal(keptIds.has("pin-2"), true);
  assert.equal(keptIds.has("roll-strong"), true);
  const body = renderRotationPrBody(plan, { nowIso: new Date(NOW).toISOString() });
  assert.match(body, /🔒 常驻/);
});
