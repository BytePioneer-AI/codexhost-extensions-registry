import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker, { resetSyncState } from "./worker.js";
import { buildReleaseDownloadUrl, selectLatestRelease } from "./telemetry.js";

const SCHEMA_SQL = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");

/** Minimal Cloudflare D1-compatible adapter backed by real in-memory SQLite (`node:sqlite`). */
function createSqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(SCHEMA_SQL);

  function wrapStatement(sql, params = []) {
    return {
      sql,
      params,
      bind(...args) {
        return wrapStatement(sql, args);
      },
      async first() {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...params);
        return row === undefined ? null : { ...row };
      },
      async all() {
        const stmt = sqlite.prepare(sql);
        const rows = stmt.all(...params).map((r) => ({ ...r }));
        return { success: true, results: rows };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...params);
        return { success: true, meta: { changes: info.changes } };
      },
    };
  }

  return {
    sqlite,
    prepare(sql) {
      return wrapStatement(sql);
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const s of statements) {
          const stmt = sqlite.prepare(s.sql);
          if (/^\s*SELECT\b/iu.test(s.sql)) {
            results.push({
              success: true,
              results: stmt.all(...s.params).map((r) => ({ ...r })),
            });
          } else {
            const info = stmt.run(...s.params);
            results.push({ success: true, results: [], meta: { changes: info.changes } });
          }
        }
        sqlite.exec("COMMIT");
        return results;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

function makeCtx() {
  const pending = [];
  return {
    waitUntil(p) {
      pending.push(Promise.resolve(p));
    },
    async flush() {
      await Promise.all(pending);
    },
  };
}

async function withFakeNow(msOrFn, fn) {
  const originalNow = Date.now;
  Date.now = typeof msOrFn === "function" ? msOrFn : () => msOrFn;
  resetSyncState();
  try {
    return await fn();
  } finally {
    Date.now = originalNow;
    resetSyncState();
  }
}

test("D1 POST /install/:id atomically increments totals and daily counts, served by GET /stats.json", async () => {
  const db = createSqliteD1();
  const env = { STATS_DB: db };
  const ctx = makeCtx();

  await withFakeNow(Date.parse("2026-11-28T10:00:00Z"), async () => {
    const r1 = await worker.fetch(
      new Request("https://ext-stats.chost.dev/install/sidebar-thread-tree", { method: "POST" }),
      env,
      ctx,
    );
    assert.equal(r1.status, 200);
    assert.deepEqual(await r1.json(), { id: "sidebar-thread-tree", downloads: 1 });

    const r2 = await worker.fetch(
      new Request("https://ext-stats.chost.dev/install/sidebar-thread-tree", { method: "POST" }),
      env,
      ctx,
    );
    assert.equal(r2.status, 200);
    assert.deepEqual(await r2.json(), { id: "sidebar-thread-tree", downloads: 2 });

    const statsRes = await worker.fetch(
      new Request("https://ext-stats.chost.dev/stats.json", { method: "GET" }),
      env,
      ctx,
    );
    assert.equal(statsRes.status, 200);
    assert.equal(statsRes.headers.get("cache-control"), "public, max-age=300, s-maxage=300");
    const stats = await statsRes.json();
    assert.deepEqual(stats.downloads, { "sidebar-thread-tree": 2 });
    assert.deepEqual(stats.downloads7d, { "sidebar-thread-tree": 2 });

    const healthRes = await worker.fetch(
      new Request("https://ext-stats.chost.dev/health", { method: "GET" }),
      env,
      ctx,
    );
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.storage, "d1");
  });
});

test("D1 GET /stats.json computes rolling 7-day UTC downloads7d and preserves legacy fields", async () => {
  const db = createSqliteD1();
  const env = { STATS_DB: db };
  const ctx = makeCtx();

  const installAt = async (iso, id, times = 1) => {
    await withFakeNow(Date.parse(iso), async () => {
      for (let i = 0; i < times; i += 1) {
        const res = await worker.fetch(
          new Request(`https://ext-stats.chost.dev/install/${id}`, { method: "POST" }),
          env,
          ctx,
        );
        assert.equal(res.status, 200);
      }
    });
  };

  // Query day is 2026-11-28 -> 7-day UTC window is [2026-11-22, 2026-11-28].
  await installAt("2026-11-20T12:00:00Z", "old-only-ext", 4); // 9th day ago -> excluded
  await installAt("2026-11-21T23:59:59Z", "sidebar-thread-tree", 2); // 8th day ago (today-7) -> excluded
  await installAt("2026-11-22T00:00:00Z", "sidebar-thread-tree", 3); // boundary start (today-6) -> included
  await installAt("2026-11-25T15:30:00Z", "sidebar-thread-tree", 1); // mid-window -> included
  await installAt("2026-11-28T08:00:00Z", "sidebar-thread-tree", 2); // today -> included
  await installAt("2026-11-28T09:00:00Z", "the-althing", 1); // today -> included

  // Guard edge rows: future day and zero-count row must not leak into downloads7d.
  await db
    .prepare(`INSERT INTO extension_downloads_daily (day, id, downloads) VALUES (?, ?, ?)`)
    .bind("2026-11-29", "the-althing", 5)
    .run();
  await db
    .prepare(`INSERT INTO extension_downloads_daily (day, id, downloads) VALUES (?, ?, ?)`)
    .bind("2026-11-28", "zero-ext", 0)
    .run();

  await withFakeNow(Date.parse("2026-11-28T12:00:00Z"), async () => {
    const res = await worker.fetch(
      new Request("https://ext-stats.chost.dev/stats.json", { method: "GET" }),
      env,
      ctx,
    );
    assert.equal(res.status, 200);
    const stats = await res.json();
    assert.equal(stats.generatedAt, "2026-11-28T12:00:00.000Z");
    assert.deepEqual(stats.downloads, {
      "old-only-ext": 4,
      "sidebar-thread-tree": 8,
      "the-althing": 1,
    });
    assert.deepEqual(stats.downloads7d, {
      "sidebar-thread-tree": 6,
      "the-althing": 1,
    });
    assert.equal("old-only-ext" in stats.downloads7d, false);
    assert.equal("zero-ext" in stats.downloads7d, false);
  });
});

test("POST /v1/telemetry/heartbeat enforces zero-ID payloads, aggregates deltas without double counting, and tracks official vs self-hosted remote access", async () => {
  const db = createSqliteD1();
  const env = { STATS_DB: db, DASHBOARD_TOKEN: "test-admin-secret-123" };
  const ctx = makeCtx();

  await withFakeNow(Date.parse("2026-11-28T02:00:00Z"), async () => {
    // Reject any payload containing client identifiers
    const withId = await worker.fetch(
      new Request("https://ext-stats.chost.dev/v1/telemetry/heartbeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          installId: "11111111-1111-4111-8111-111111111111",
          dailyActive: true,
        }),
      }),
      env,
      ctx,
    );
    assert.equal(withId.status, 400);

    // Reject empty payloads
    const empty = await worker.fetch(
      new Request("https://ext-stats.chost.dev/v1/telemetry/heartbeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
      env,
      ctx,
    );
    assert.equal(empty.status, 400);

    // First heartbeat from machine A (morning: Desktop only)
    const req1 = new Request("https://ext-stats.chost.dev/v1/telemetry/heartbeat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        newInstall: true,
        dailyActive: true,
        weeklyActive: true,
        monthlyActive: true,
        appVersion: "0.28.2",
        codexDesktopVersion: "26.1023.50603",
        os: "darwin",
        arch: "arm64",
        uiLanguage: "zh-CN",
        surfaces: ["codex-desktop"],
        harnesses: ["codex", "claude-code", "invalid-harness-should-drop"],
      }),
    });
    Object.defineProperty(req1, "cf", { value: { country: "CN" } });
    const h1 = await worker.fetch(req1, env, ctx);
    assert.equal(h1.status, 200);
    assert.deepEqual(await h1.json(), { ok: true, day: "2026-11-28" });

    // Same-day delta from machine A (afternoon: mobile via Official Relay + Pi)
    // Does NOT repeat dailyActive, version, os, uiLanguage, or country!
    const req2 = new Request("https://ext-stats.chost.dev/v1/telemetry/heartbeat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        surfaces: ["web", "web-mobile"],
        harnesses: ["pi"],
        remoteAccess: ["official-relay"],
        remoteAny: true,
      }),
    });
    Object.defineProperty(req2, "cf", { value: { country: "CN" } });
    const h2 = await worker.fetch(req2, env, ctx);
    assert.equal(h2.status, 200);

    // Heartbeat from machine B using self-hosted relay + tailscale-serve
    const reqB = new Request("https://ext-stats.chost.dev/v1/telemetry/heartbeat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        newInstall: true,
        dailyActive: true,
        weeklyActive: true,
        monthlyActive: true,
        appVersion: "0.28.2",
        os: "linux",
        arch: "x64",
        uiLanguage: "en",
        surfaces: ["web"],
        harnesses: ["antigravity"],
        remoteAccess: ["self-hosted-relay", "tailscale-serve"],
        remoteAny: true,
      }),
    });
    Object.defineProperty(reqB, "cf", { value: { country: "US" } });
    assert.equal((await worker.fetch(reqB, env, ctx)).status, 200);

    // Dashboard overview via Bearer token
    const overviewRes = await worker.fetch(
      new Request("https://ext-stats.chost.dev/v1/dashboard/overview?days=7", {
        headers: { Authorization: "Bearer test-admin-secret-123" },
      }),
      env,
      ctx,
    );
    assert.equal(overviewRes.status, 200);
    const data = await overviewRes.json();

    assert.equal(data.summary.dauToday, 2);
    assert.equal(data.summary.newUsersToday, 2);
    assert.equal(data.summary.wau, 2);
    assert.equal(data.summary.mau, 2);
    assert.equal(data.summary.totalInstalls, 2);
    assert.equal(data.summary.remoteUsersToday, 2);

    assert.deepEqual(data.breakdowns.appVersions.today, [{ dim: "0.28.2", count: 2 }]);
    assert.deepEqual(data.breakdowns.countries.today, [
      { dim: "CN", count: 1 },
      { dim: "US", count: 1 },
    ]);
    assert.deepEqual(data.breakdowns.uiLanguages.today, [
      { dim: "en", count: 1 },
      { dim: "zh", count: 1 },
    ]);
    assert.deepEqual(data.breakdowns.remoteAccess.today, [
      { dim: "official-relay", count: 1 },
      { dim: "self-hosted-relay", count: 1 },
      { dim: "tailscale-serve", count: 1 },
    ]);
    assert.deepEqual(
      data.breakdowns.harnesses.today.map((x) => x.dim),
      ["antigravity", "claude-code", "codex", "pi"],
    );
  });
});

test("Zero-ID client-computed D1 and D7 retention booleans credit exact cohort days", async () => {
  const db = createSqliteD1();
  const env = { STATS_DB: db, DASHBOARD_TOKEN: "secret-key" };
  const ctx = makeCtx();

  const send = async (dayIso, body) =>
    withFakeNow(Date.parse(dayIso), () =>
      worker.fetch(
        new Request("https://ext-stats.chost.dev/v1/telemetry/heartbeat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
        env,
        ctx,
      ),
    );

  // Day 0 (2026-11-01): 2 new installs join
  assert.equal(
    (
      await send("2026-11-01T09:00:00Z", {
        newInstall: true,
        dailyActive: true,
        weeklyActive: true,
        monthlyActive: true,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await send("2026-11-01T10:00:00Z", {
        newInstall: true,
        dailyActive: true,
        weeklyActive: true,
        monthlyActive: true,
      })
    ).status,
    200,
  );
  // Day 1 (2026-11-02): 1 returns with retainedD1: true
  assert.equal(
    (await send("2026-11-02T09:00:00Z", { dailyActive: true, retainedD1: true })).status,
    200,
  );
  // Day 7 (2026-11-08): 1 returns with retainedD7: true
  assert.equal(
    (
      await send("2026-11-08T09:00:00Z", {
        dailyActive: true,
        weeklyActive: true,
        retainedD7: true,
      })
    ).status,
    200,
  );

  await withFakeNow(Date.parse("2026-11-08T12:00:00Z"), async () => {
    const res = await worker.fetch(
      new Request("https://ext-stats.chost.dev/v1/dashboard/overview?days=14", {
        headers: { Authorization: "Bearer secret-key" },
      }),
      env,
      ctx,
    );
    const data = await res.json();
    assert.equal(data.summary.totalInstalls, 2);
    assert.equal(data.summary.mau, 2);
    assert.equal(data.summary.retention.d1Cohort, 2);
    assert.equal(data.summary.retention.d1Returned, 1);
    assert.equal(data.summary.retention.d1Rate, 0.5);
    assert.equal(data.summary.retention.d7Cohort, 2);
    assert.equal(data.summary.retention.d7Returned, 1);
    assert.equal(data.summary.retention.d7Rate, 0.5);
  });

  // Verify database schema contains NO device tables
  const tables = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all();
  const tableNames = tables.results.map((r) => r.name);
  assert.equal(tableNames.includes("devices"), false);
  assert.equal(tableNames.includes("daily_device_state"), false);
});

test("Dashboard cookie auth rejects invalid tokens and grants signed session cookie", async () => {
  const db = createSqliteD1();
  const env = { STATS_DB: db, DASHBOARD_TOKEN: "top-secret-token" };
  const ctx = makeCtx();

  const unauth = await worker.fetch(
    new Request("https://ext-stats.chost.dev/v1/dashboard/overview"),
    env,
    ctx,
  );
  assert.equal(unauth.status, 401);

  const badLogin = await worker.fetch(
    new Request("https://ext-stats.chost.dev/v1/dashboard/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "wrong" }),
    }),
    env,
    ctx,
  );
  assert.equal(badLogin.status, 401);

  const goodLogin = await worker.fetch(
    new Request("https://ext-stats.chost.dev/v1/dashboard/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "top-secret-token" }),
    }),
    env,
    ctx,
  );
  assert.equal(goodLogin.status, 200);
  const setCookie = goodLogin.headers.get("set-cookie");
  assert.ok(setCookie?.startsWith("__Host-ch_dash_session=v1."));
  assert.ok(setCookie.includes("HttpOnly"));
  assert.ok(setCookie.includes("Secure"));

  const cookiePair = setCookie.split(";")[0];

  const authedOverview = await worker.fetch(
    new Request("https://ext-stats.chost.dev/v1/dashboard/overview?days=7", {
      headers: { Cookie: cookiePair },
    }),
    env,
    ctx,
  );
  assert.equal(authedOverview.status, 200);

  const htmlRes = await worker.fetch(
    new Request("https://ext-stats.chost.dev/dashboard", {
      headers: { Cookie: cookiePair },
    }),
    env,
    ctx,
  );
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.ok(html.includes('"authenticated":true'));
});

test("D1 role likes lazily create role_likes table, enforce validation, and cache GET /roles/likes.json", async () => {
  const db = createSqliteD1();
  // Simulate a pre-migration D1 database where role_likes does not exist yet.
  db.sqlite.exec("DROP TABLE role_likes");

  let d1SelectCount = 0;
  const originalPrepare = db.prepare.bind(db);
  const countingDb = {
    ...db,
    prepare(sql) {
      if (/^\s*SELECT\s+slug,\s*likes\s+FROM\s+role_likes\b/iu.test(sql)) {
        d1SelectCount += 1;
      }
      return originalPrepare(sql);
    },
  };

  const cacheEntries = new Map();
  const mockCache = {
    async match(req) {
      const key = typeof req === "string" ? req : req.url;
      const hit = cacheEntries.get(key);
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      const key = typeof req === "string" ? req : req.url;
      cacheEntries.set(key, res.clone());
    },
  };

  const hasCaches = Object.hasOwn(globalThis, "caches");
  const originalCaches = globalThis.caches;
  Object.defineProperty(globalThis, "caches", {
    value: { default: mockCache },
    configurable: true,
    writable: true,
  });

  try {
    const env = { STATS_DB: countingDb };
    const ctx = makeCtx();

    // 1. Empty table returns empty likes map and populates Edge Cache.
    const emptyRes = await worker.fetch(
      new Request("https://ext-stats.chost.dev/roles/likes.json?v=1", { method: "GET" }),
      env,
      ctx,
    );
    await ctx.flush();
    assert.equal(emptyRes.status, 200);
    assert.equal(emptyRes.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
    assert.deepEqual((await emptyRes.json()).likes, {});
    assert.equal(d1SelectCount, 1);

    // 2. Second GET with different query string hits Edge Cache (zero new D1 queries).
    const cachedRes = await worker.fetch(
      new Request("https://ext-stats.chost.dev/roles/likes.json?v=2", { method: "GET" }),
      env,
      ctx,
    );
    assert.equal(cachedRes.status, 200);
    assert.deepEqual((await cachedRes.json()).likes, {});
    assert.equal(d1SelectCount, 1);

    // 3. POST /roles/like with default delta = 1 and explicit delta = 3.
    const like1 = await worker.fetch(
      new Request("https://ext-stats.chost.dev/roles/like", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: "security-auditor" }),
      }),
      env,
      ctx,
    );
    assert.equal(like1.status, 200);
    assert.equal(like1.headers.get("cache-control"), "no-store");
    assert.deepEqual(await like1.json(), { ok: true, slug: "security-auditor", likes: 1 });

    const like2 = await worker.fetch(
      new Request("https://ext-stats.chost.dev/roles/like", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: "security-auditor", delta: 3 }),
      }),
      env,
      ctx,
    );
    assert.equal(like2.status, 200);
    assert.deepEqual(await like2.json(), { ok: true, slug: "security-auditor", likes: 4 });

    // 4. Reject invalid slugs and out-of-range deltas.
    for (const badBody of [
      { slug: "Bad_Slug" },
      { slug: "-leading-dash" },
      { slug: "" },
      { slug: "security-auditor", delta: 0 },
      { slug: "security-auditor", delta: 6 },
      { slug: "security-auditor", delta: 1.5 },
      { slug: "security-auditor", delta: "2" },
    ]) {
      const badRes = await worker.fetch(
        new Request("https://ext-stats.chost.dev/roles/like", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(badBody),
        }),
        env,
        ctx,
      );
      assert.equal(badRes.status, 400);
    }

    // 5. After cache expiry, GET /roles/likes.json reflects updated D1 totals.
    cacheEntries.clear();
    const updatedRes = await worker.fetch(
      new Request("https://ext-stats.chost.dev/roles/likes.json", { method: "GET" }),
      env,
      ctx,
    );
    await ctx.flush();
    assert.equal(updatedRes.status, 200);
    assert.deepEqual((await updatedRes.json()).likes, { "security-auditor": 4 });
    assert.equal(d1SelectCount, 2);

    // 6. Missing storage bindings return 503.
    const unavailGet = await worker.fetch(
      new Request("https://ext-stats.chost.dev/roles/likes.json?fresh=1", { method: "GET" }),
      {},
      ctx,
    );
    assert.equal(unavailGet.status, 200); // Still served from cache while warm
    cacheEntries.clear();
    const unavailGetCold = await worker.fetch(
      new Request("https://ext-stats.chost.dev/roles/likes.json", { method: "GET" }),
      {},
      ctx,
    );
    assert.equal(unavailGetCold.status, 503);
    const unavailPost = await worker.fetch(
      new Request("https://ext-stats.chost.dev/roles/like", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: "security-auditor" }),
      }),
      {},
      ctx,
    );
    assert.equal(unavailPost.status, 503);
  } finally {
    if (hasCaches) {
      Object.defineProperty(globalThis, "caches", {
        value: originalCaches,
        configurable: true,
        writable: true,
      });
    } else {
      delete globalThis.caches;
    }
  }
});

test("D1 extension likes lazily create extension_likes table, expose likes on /stats.json and /extensions/likes.json, and validate POST /extensions/like", async () => {
  const db = createSqliteD1();
  // Simulate a pre-migration D1 database where extension_likes does not exist yet.
  db.sqlite.exec("DROP TABLE extension_likes");

  let d1SelectCount = 0;
  const originalPrepare = db.prepare.bind(db);
  const countingDb = {
    ...db,
    prepare(sql) {
      if (/^\s*SELECT\s+id,\s*likes\s+FROM\s+extension_likes\b/iu.test(sql)) {
        d1SelectCount += 1;
      }
      return originalPrepare(sql);
    },
  };

  const cacheEntries = new Map();
  const mockCache = {
    async match(req) {
      const key = typeof req === "string" ? req : req.url;
      const hit = cacheEntries.get(key);
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      const key = typeof req === "string" ? req : req.url;
      cacheEntries.set(key, res.clone());
    },
    async delete(req) {
      const key = typeof req === "string" ? req : req.url;
      return cacheEntries.delete(key);
    },
  };

  const hasCaches = Object.hasOwn(globalThis, "caches");
  const originalCaches = globalThis.caches;
  Object.defineProperty(globalThis, "caches", {
    value: { default: mockCache },
    configurable: true,
    writable: true,
  });

  try {
    const env = { STATS_DB: countingDb };
    const ctx = makeCtx();

    // 1. Empty table returns empty likes map on /extensions/likes.json and populates Edge Cache.
    const emptyRes = await worker.fetch(
      new Request("https://ext-stats.chost.dev/extensions/likes.json?v=1", { method: "GET" }),
      env,
      ctx,
    );
    await ctx.flush();
    assert.equal(emptyRes.status, 200);
    assert.equal(emptyRes.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
    assert.deepEqual((await emptyRes.json()).likes, {});
    assert.equal(d1SelectCount, 1);

    // 2. Second GET with different query string hits Edge Cache (zero new D1 queries).
    const cachedRes = await worker.fetch(
      new Request("https://ext-stats.chost.dev/extensions/likes.json?v=2", { method: "GET" }),
      env,
      ctx,
    );
    assert.equal(cachedRes.status, 200);
    assert.deepEqual((await cachedRes.json()).likes, {});
    assert.equal(d1SelectCount, 1);

    // 3. Seed an install and warm /stats.json cache before liking.
    const installRes = await worker.fetch(
      new Request("https://ext-stats.chost.dev/install/sidebar-thread-tree", { method: "POST" }),
      env,
      ctx,
    );
    assert.equal(installRes.status, 200);
    const statsBefore = await worker.fetch(
      new Request("https://ext-stats.chost.dev/stats.json", { method: "GET" }),
      env,
      ctx,
    );
    await ctx.flush();
    assert.equal(statsBefore.status, 200);
    const statsBeforeBody = await statsBefore.json();
    assert.deepEqual(statsBeforeBody.downloads, { "sidebar-thread-tree": 1 });
    assert.deepEqual(statsBeforeBody.likes, {});

    // 4. POST /extensions/like with default delta = 1 and explicit delta = 3.
    const like1 = await worker.fetch(
      new Request("https://ext-stats.chost.dev/extensions/like", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "sidebar-thread-tree" }),
      }),
      env,
      ctx,
    );
    await ctx.flush();
    assert.equal(like1.status, 200);
    assert.equal(like1.headers.get("cache-control"), "no-store");
    assert.deepEqual(await like1.json(), { ok: true, id: "sidebar-thread-tree", likes: 1 });

    const like2 = await worker.fetch(
      new Request("https://ext-stats.chost.dev/extensions/like", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "sidebar-thread-tree", delta: 3 }),
      }),
      env,
      ctx,
    );
    await ctx.flush();
    assert.equal(like2.status, 200);
    assert.deepEqual(await like2.json(), { ok: true, id: "sidebar-thread-tree", likes: 4 });

    // 5. Reject invalid IDs and out-of-range deltas.
    for (const badBody of [
      { id: "Bad_ID" },
      { id: "-leading-dash" },
      { id: "double--dash" },
      { id: "" },
      { id: "sidebar-thread-tree", delta: 0 },
      { id: "sidebar-thread-tree", delta: 6 },
      { id: "sidebar-thread-tree", delta: 1.5 },
      { id: "sidebar-thread-tree", delta: "2" },
    ]) {
      const badRes = await worker.fetch(
        new Request("https://ext-stats.chost.dev/extensions/like", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(badBody),
        }),
        env,
        ctx,
      );
      assert.equal(badRes.status, 400);
    }

    // 6. POST /extensions/like invalidated Edge Cache for both /extensions/likes.json and /stats.json.
    const updatedLikesRes = await worker.fetch(
      new Request("https://ext-stats.chost.dev/extensions/likes.json", { method: "GET" }),
      env,
      ctx,
    );
    await ctx.flush();
    assert.equal(updatedLikesRes.status, 200);
    assert.deepEqual((await updatedLikesRes.json()).likes, { "sidebar-thread-tree": 4 });

    const statsAfter = await worker.fetch(
      new Request("https://ext-stats.chost.dev/stats.json", { method: "GET" }),
      env,
      ctx,
    );
    await ctx.flush();
    assert.equal(statsAfter.status, 200);
    const statsAfterBody = await statsAfter.json();
    assert.deepEqual(statsAfterBody.downloads, { "sidebar-thread-tree": 1 });
    assert.deepEqual(statsAfterBody.downloads7d, { "sidebar-thread-tree": 1 });
    assert.deepEqual(statsAfterBody.likes, { "sidebar-thread-tree": 4 });

    // 7. Missing storage bindings return 503 on cold cache.
    cacheEntries.clear();
    const unavailGetCold = await worker.fetch(
      new Request("https://ext-stats.chost.dev/extensions/likes.json", { method: "GET" }),
      {},
      ctx,
    );
    assert.equal(unavailGetCold.status, 503);
    const unavailPost = await worker.fetch(
      new Request("https://ext-stats.chost.dev/extensions/like", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "sidebar-thread-tree" }),
      }),
      {},
      ctx,
    );
    assert.equal(unavailPost.status, 503);
  } finally {
    if (hasCaches) {
      Object.defineProperty(globalThis, "caches", {
        value: originalCaches,
        configurable: true,
        writable: true,
      });
    } else {
      delete globalThis.caches;
    }
  }
});

test("D1 GET /stats.json and GET /extensions/likes.json degrade gracefully if extension_likes table is missing and cannot be created", async () => {
  const db = createSqliteD1();
  db.sqlite.exec("DROP TABLE extension_likes");
  await db
    .prepare(`INSERT INTO extension_downloads (id, downloads, updated_at) VALUES (?, ?, ?)`)
    .bind("focus-pomodoro", 7, "2026-11-28T00:00:00Z")
    .run();

  const originalPrepare = db.prepare.bind(db);
  const readOnlyNoLikesDb = {
    ...db,
    prepare(sql) {
      if (/CREATE TABLE IF NOT EXISTS extension_likes/iu.test(sql)) {
        return {
          bind() {
            return this;
          },
          async run() {
            throw new Error("no such table: extension_likes");
          },
        };
      }
      return originalPrepare(sql);
    },
  };

  const statsRes = await worker.fetch(
    new Request("https://ext-stats.chost.dev/stats.json", { method: "GET" }),
    { STATS_DB: readOnlyNoLikesDb },
    makeCtx(),
  );
  assert.equal(statsRes.status, 200);
  const stats = await statsRes.json();
  assert.deepEqual(stats.downloads, { "focus-pomodoro": 7 });
  assert.deepEqual(stats.likes, {});

  const likesRes = await worker.fetch(
    new Request("https://ext-stats.chost.dev/extensions/likes.json", { method: "GET" }),
    { STATS_DB: readOnlyNoLikesDb },
    makeCtx(),
  );
  assert.equal(likesRes.status, 200);
  assert.deepEqual((await likesRes.json()).likes, {});
});

test("GET /go/:slug performs 302 no-store redirects, tracks daily salted UV/PV/source/country, and aggregates into /v1/dashboard/overview", async () => {
  const db = createSqliteD1();
  // Simulate pre-migration D1 without sponsor tables to verify lazy table creation.
  db.sqlite.exec("DROP TABLE sponsor_clicks");
  db.sqlite.exec("DROP TABLE sponsor_clicks_daily");
  db.sqlite.exec("DROP TABLE sponsor_clicks_dims_daily");
  db.sqlite.exec("DROP TABLE sponsor_click_dedup");

  const env = {
    STATS_DB: db,
    DASHBOARD_TOKEN: "sponsor-test-secret",
  };
  const browserUa =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

  const click = async (iso, path, { ip, ua = browserUa, country, method = "GET", extraHeaders = {} } = {}) => {
    return withFakeNow(Date.parse(iso), async () => {
      const ctx = makeCtx();
      const headers = { ...extraHeaders };
      if (ua !== null) headers["User-Agent"] = ua;
      if (ip) headers["CF-Connecting-IP"] = ip;
      const req = new Request(`https://ext-stats.chost.dev${path}`, { method, headers });
      if (country) Object.defineProperty(req, "cf", { value: { country } });
      const res = await worker.fetch(req, env, ctx);
      await ctx.flush();
      return res;
    });
  };

  // Day 1 (2026-12-06): user A clicks vibeapi?src=zh twice -> PV=2, UV=1
  const r1 = await click("2026-12-06T08:00:00Z", "/go/vibeapi?src=zh", {
    ip: "203.0.113.10",
    country: "CN",
  });
  assert.equal(r1.status, 302);
  assert.equal(r1.headers.get("location"), "https://vibeapi.cc/sign-up?aff=AOYp");
  assert.equal(r1.headers.get("cache-control"), "no-store");
  assert.equal(r1.headers.get("x-robots-tag"), "noindex, nofollow");

  const r2 = await click("2026-12-06T09:00:00Z", "/go/vibeapi?src=zh", {
    ip: "203.0.113.10",
    country: "CN",
  });
  assert.equal(r2.status, 302);
  assert.equal(r2.headers.get("location"), "https://vibeapi.cc/sign-up?aff=AOYp");

  // Day 1: user B clicks mtnapi?src=en -> PV=1, UV=1
  const r3 = await click("2026-12-06T10:00:00Z", "/go/mtnapi?src=en", {
    ip: "198.51.100.22",
    country: "US",
  });
  assert.equal(r3.status, 302);
  assert.equal(r3.headers.get("location"), "https://mtnapi.com/r/chosde");
  assert.equal(r3.headers.get("cache-control"), "no-store");

  // Day 3 (2026-12-08): user A clicks vibeapi?src=ko -> new day counts UV again and prunes day 1 dedup rows
  const r4 = await click("2026-12-08T11:00:00Z", "/go/vibeapi?src=ko", {
    ip: "203.0.113.10",
    country: "KR",
  });
  assert.equal(r4.status, 302);
  assert.equal(r4.headers.get("location"), "https://vibeapi.cc/sign-up?aff=AOYp");

  // Day 3: user C clicks vibeapi with no src (direct) and unknown src (other)
  const r5 = await click("2026-12-08T12:00:00Z", "/go/vibeapi", {
    ip: "192.0.2.55",
    country: "JP",
  });
  assert.equal(r5.status, 302);

  // Verify privacy invariant: raw IPs are never persisted and old dedup rows (< 2026-12-07) are pruned.
  const dedupRows = await db.prepare(`SELECT day, slug, visitor_hash FROM sponsor_click_dedup`).all();
  assert.ok(dedupRows.results.length >= 2);
  for (const row of dedupRows.results) {
    assert.ok(row.day >= "2026-12-07", `stale dedup row should be pruned: ${row.day}`);
    assert.equal(row.visitor_hash.includes("203.0.113.10"), false);
    assert.equal(row.visitor_hash.includes("192.0.2.55"), false);
    assert.match(row.visitor_hash, /^[0-9a-f]{32}$/u);
  }

  // Verify /v1/dashboard/overview sponsor aggregation
  await withFakeNow(Date.parse("2026-12-08T13:00:00Z"), async () => {
    const overviewRes = await worker.fetch(
      new Request("https://ext-stats.chost.dev/v1/dashboard/overview?days=7", {
        headers: { Authorization: "Bearer sponsor-test-secret" },
      }),
      env,
      makeCtx(),
    );
    assert.equal(overviewRes.status, 200);
    const data = await overviewRes.json();

    assert.deepEqual(data.sponsors.summary, {
      totalClicks: 5,
      totalUniqueClicks: 4,
      rangeClicks: 5,
      rangeUniqueClicks: 4,
      todayClicks: 2,
      todayUniqueClicks: 2,
    });

    const vibe = data.sponsors.items.find((i) => i.slug === "vibeapi");
    const mtn = data.sponsors.items.find((i) => i.slug === "mtnapi");
    assert.ok(vibe && mtn);
    assert.equal(vibe.name, "VibeAPI");
    assert.equal(vibe.totalClicks, 4);
    assert.equal(vibe.totalUniqueClicks, 3);
    assert.equal(vibe.rangeClicks, 4);
    assert.equal(vibe.rangeUniqueClicks, 3);
    assert.equal(vibe.todayClicks, 2);
    assert.equal(vibe.todayUniqueClicks, 2);
    assert.deepEqual(vibe.sources.range, [
      { dim: "zh", count: 2 },
      { dim: "direct", count: 1 },
      { dim: "ko", count: 1 },
    ]);
    assert.deepEqual(vibe.countries.range, [
      { dim: "CN", count: 2 },
      { dim: "JP", count: 1 },
      { dim: "KR", count: 1 },
    ]);

    assert.equal(mtn.name, "Mountains API");
    assert.equal(mtn.totalClicks, 1);
    assert.equal(mtn.totalUniqueClicks, 1);
    assert.equal(mtn.todayClicks, 0);
    assert.deepEqual(mtn.sources.range, [{ dim: "en", count: 1 }]);
    assert.deepEqual(mtn.countries.range, [{ dim: "US", count: 1 }]);

    assert.deepEqual(data.sponsors.breakdowns.sources.range, [
      { dim: "zh", count: 2 },
      { dim: "direct", count: 1 },
      { dim: "en", count: 1 },
      { dim: "ko", count: 1 },
    ]);
    assert.deepEqual(data.sponsors.breakdowns.sources.today, [
      { dim: "direct", count: 1 },
      { dim: "ko", count: 1 },
    ]);
    assert.deepEqual(data.sponsors.breakdowns.countries.range, [
      { dim: "CN", count: 2 },
      { dim: "JP", count: 1 },
      { dim: "KR", count: 1 },
      { dim: "US", count: 1 },
    ]);

    const day1 = data.sponsors.series.find((p) => p.day === "2026-12-06");
    const day3 = data.sponsors.series.find((p) => p.day === "2026-12-08");
    assert.deepEqual(day1, {
      day: "2026-12-06",
      clicks: 3,
      uniqueClicks: 2,
      bySlug: { vibeapi: 2, mtnapi: 1 },
    });
    assert.deepEqual(day3, {
      day: "2026-12-08",
      clicks: 2,
      uniqueClicks: 2,
      bySlug: { vibeapi: 2, mtnapi: 0 },
    });

    // Dashboard HTML renders Sponsor Clicks section with valid inline script
    const htmlRes = await worker.fetch(
      new Request("https://ext-stats.chost.dev/dashboard"),
      env,
      makeCtx(),
    );
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes("Sponsor Clicks / 赞助商点击"));
    const scriptMatch = /<script>([\s\S]*?)<\/script>/u.exec(html);
    assert.ok(scriptMatch?.[1]);
    assert.doesNotThrow(() => new Function(scriptMatch[1]));
  });
});

test("/go/:slug prevents open redirects, ignores HEAD/bots/prefetch, and stays resilient when D1 fails", async () => {
  const db = createSqliteD1();
  const env = { STATS_DB: db, DASHBOARD_TOKEN: "secret" };
  const ctx = makeCtx();

  // 1. Unknown slugs and open-redirect attempts redirect safely to https://chost.dev without counting.
  for (const badPath of [
    "/go",
    "/go/",
    "/go/unknown",
    "/go/https://evil.example",
    "/go/%2f%2fevil.example",
    "/go/vibeapi/extra",
    "/go/%E0%A4%A",
  ]) {
    const res = await worker.fetch(
      new Request(`https://ext-stats.chost.dev${badPath}`, {
        headers: { "User-Agent": "Mozilla/5.0 Chrome/131.0" },
      }),
      env,
      ctx,
    );
    assert.equal(res.status, 302, `expected 302 for ${badPath}`);
    assert.equal(res.headers.get("location"), "https://chost.dev");
    assert.equal(res.headers.get("cache-control"), "no-store");
  }

  // Non-GET/HEAD methods return 405
  const postRes = await worker.fetch(
    new Request("https://ext-stats.chost.dev/go/vibeapi", { method: "POST" }),
    env,
    ctx,
  );
  assert.equal(postRes.status, 405);

  // 2. HEAD requests return 302 but do NOT increment counters.
  const headRes = await worker.fetch(
    new Request("https://ext-stats.chost.dev/go/vibeapi?src=zh", {
      method: "HEAD",
      headers: { "User-Agent": "Mozilla/5.0 Chrome/131.0" },
    }),
    env,
    ctx,
  );
  assert.equal(headRes.status, 302);
  assert.equal(headRes.headers.get("location"), "https://vibeapi.cc/sign-up?aff=AOYp");
  assert.equal(headRes.headers.get("cache-control"), "no-store");

  // 3. Common crawlers, preview bots, CLI tools, and prefetch headers do NOT increment counters.
  for (const [ua, extra] of [
    ["Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", {}],
    ["Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)", {}],
    ["github-camo (abc123)", {}],
    ["curl/8.7.1", {}],
    ["Mozilla/5.0 Chrome/131.0", { "Sec-Purpose": "prefetch" }],
    ["Mozilla/5.0 Chrome/131.0", { Purpose: "preview" }],
  ]) {
    const res = await worker.fetch(
      new Request("https://ext-stats.chost.dev/go/mtnapi?src=en", {
        headers: { "User-Agent": ua, ...extra },
      }),
      env,
      ctx,
    );
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "https://mtnapi.com/r/chosde");
  }

  await ctx.flush();
  const rows = await db.prepare(`SELECT * FROM sponsor_clicks`).all();
  assert.equal(rows.results.length, 0);

  // 4. D1 write failure never breaks 302 redirect or throws unhandled rejection.
  const brokenDb = {
    prepare() {
      return {
        bind() {
          return this;
        },
        async run() {
          throw new Error("D1 storage down");
        },
        async all() {
          throw new Error("D1 storage down");
        },
      };
    },
    async batch() {
      throw new Error("D1 batch failure");
    },
  };
  const failCtx = makeCtx();
  const resWithBrokenDb = await worker.fetch(
    new Request("https://ext-stats.chost.dev/go/vibeapi?src=zh", {
      headers: { "User-Agent": "Mozilla/5.0 Chrome/131.0" },
    }),
    { STATS_DB: brokenDb },
    failCtx,
  );
  assert.equal(resWithBrokenDb.status, 302);
  assert.equal(resWithBrokenDb.headers.get("location"), "https://vibeapi.cc/sign-up?aff=AOYp");
  assert.equal(resWithBrokenDb.headers.get("cache-control"), "no-store");
  await assert.doesNotReject(() => failCtx.flush());

  // 5. /v1/dashboard/overview degrades gracefully if sponsor tables cannot be created or read.
  const preMigrationDb = createSqliteD1();
  preMigrationDb.sqlite.exec("DROP TABLE sponsor_clicks");
  preMigrationDb.sqlite.exec("DROP TABLE sponsor_clicks_daily");
  preMigrationDb.sqlite.exec("DROP TABLE sponsor_clicks_dims_daily");
  preMigrationDb.sqlite.exec("DROP TABLE sponsor_click_dedup");

  const origBatch = preMigrationDb.batch.bind(preMigrationDb);
  const readOnlySponsorDb = {
    ...preMigrationDb,
    async batch(stmts) {
      if (stmts.some((s) => /sponsor_clicks/iu.test(s.sql))) {
        throw new Error("attempt to write a readonly database");
      }
      return origBatch(stmts);
    },
  };

  const overviewRes = await worker.fetch(
    new Request("https://ext-stats.chost.dev/v1/dashboard/overview?days=7", {
      headers: { Authorization: "Bearer secret" },
    }),
    { STATS_DB: readOnlySponsorDb, DASHBOARD_TOKEN: "secret" },
    makeCtx(),
  );
  assert.equal(overviewRes.status, 200);
  const overview = await overviewRes.json();
  assert.equal(overview.sponsors.summary.totalClicks, 0);
  assert.equal(overview.sponsors.items.length, 2);
  assert.deepEqual(
    overview.sponsors.items.map((i) => i.slug),
    ["vibeapi", "mtnapi"],
  );
});

test("starPromptEvents: aggregates shown, clicked, notClicked, click methods, and daily trend", async () => {
  const db = createSqliteD1();
  const env = { STATS_DB: db, DASHBOARD_TOKEN: "star-funnel-secret" };

  const send = async (isoTime, payload) => {
    await withFakeNow(Date.parse(isoTime), async () => {
      const res = await worker.fetch(
        new Request("https://ext-stats.chost.dev/v1/telemetry/heartbeat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
        env,
        makeCtx(),
      );
      assert.equal(res.status, 200);
    });
  };

  // User A: saw card & starred via gh on Day 1
  await send("2026-12-07T08:00:00Z", { starPromptEvents: ["shown", "clicked", "starred-gh"] });
  // User B: saw card & dismissed on Day 1
  await send("2026-12-07T09:00:00Z", { starPromptEvents: ["shown", "dismissed"] });
  // User C: saw card on Day 2, clicked browser fallback
  await send("2026-12-08T08:00:00Z", { starPromptEvents: ["shown", "clicked", "opened-browser"] });
  // User D: saw card on Day 2, neither clicked nor dismissed
  await send("2026-12-08T09:00:00Z", { starPromptEvents: ["shown"] });

  await withFakeNow(Date.parse("2026-12-08T12:00:00Z"), async () => {
    const res = await worker.fetch(
      new Request("https://ext-stats.chost.dev/v1/dashboard/overview?days=7", {
        headers: { Authorization: "Bearer star-funnel-secret" },
      }),
      env,
      makeCtx(),
    );
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.deepEqual(data.starPrompt.lifetime, {
      shown: 4,
      clicked: 2,
      notClicked: 2,
      starredGh: 1,
      openedBrowser: 1,
      dismissed: 1,
      clickRate: 0.5,
    });
    assert.deepEqual(data.starPrompt.today, {
      shown: 2,
      clicked: 1,
      notClicked: 1,
      starredGh: 0,
      openedBrowser: 1,
      dismissed: 0,
      clickRate: 0.5,
    });

    const day1 = data.series.find((p) => p.day === "2026-12-07");
    const day2 = data.series.find((p) => p.day === "2026-12-08");
    assert.equal(day1.starShown, 2);
    assert.equal(day1.starClicked, 1);
    assert.equal(day1.starDismissed, 1);
    assert.equal(day2.starShown, 2);
    assert.equal(day2.starClicked, 1);
    assert.equal(day2.starDismissed, 0);

    const htmlRes = await worker.fetch(
      new Request("https://ext-stats.chost.dev/dashboard"),
      env,
      makeCtx(),
    );
    const html = await htmlRes.text();
    assert.ok(html.includes("GitHub Star 引导漏斗"));
    assert.ok(html.includes("看到但未点击人数"));
  });
});

function makeRequestWithCf(url, init = {}, cf = undefined) {
  const req = new Request(url, init);
  if (cf) {
    Object.defineProperty(req, "cf", { value: cf, configurable: true });
  }
  return req;
}

test("POST /v1/downloads/ping enforces zero-ID allowlist and aggregates into D1", async () => {
  const db = createSqliteD1();
  const env = { STATS_DB: db };

  await withFakeNow(Date.parse("2026-12-13T10:00:00Z"), async () => {
    // Reject forbidden identifier fields (camelCase and snake_case)
    for (const badBody of [
      { version: "0.45.0", platform: "macos-arm64", source: "cnb", installId: "abc" },
      { version: "0.45.0", platform: "macos-arm64", source: "cnb", device_id: "xyz" },
      { version: "0.45.0", platform: "macos-arm64", source: "cnb", userId: "u1" },
      { version: "0.45.0", platform: "macos-arm64", source: "cnb", ip: "1.2.3.4" },
    ]) {
      const res = await worker.fetch(
        new Request("https://ext-stats.chost.dev/v1/downloads/ping", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(badBody),
        }),
        env,
        makeCtx(),
      );
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.error, /identifiers/i);
    }

    // Reject unknown fields, bad source, bad platform, bad asset, missing platform+asset
    for (const badBody of [
      { version: "0.45.0", platform: "macos-arm64", source: "cnb", extraField: 1 },
      { version: "0.45.0", platform: "macos-arm64", source: "evil" },
      { version: "0.45.0", platform: "bsd-sparc", source: "github" },
      { version: "0.45.0", asset: "../etc/passwd", source: "github" },
      { version: "0.45.0", source: "github" },
      { version: "0.45.0", platform: "macos-arm64", source: "github", channel: "email" },
    ]) {
      const res = await worker.fetch(
        new Request("https://ext-stats.chost.dev/v1/downloads/ping", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(badBody),
        }),
        env,
        makeCtx(),
      );
      assert.equal(res.status, 400);
    }

    // Wrong HTTP method -> 405
    const getRes = await worker.fetch(
      new Request("https://ext-stats.chost.dev/v1/downloads/ping", { method: "GET" }),
      env,
      makeCtx(),
    );
    assert.equal(getRes.status, 405);

    // Valid ping with platform only (strips optional leading v, defaults channel to "app")
    const ok1 = await worker.fetch(
      makeRequestWithCf(
        "https://ext-stats.chost.dev/v1/downloads/ping",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            version: "v0.45.0",
            platform: "macos-arm64",
            source: "cnb",
          }),
        },
        { country: "CN" },
      ),
      env,
      makeCtx(),
    );
    assert.equal(ok1.status, 204);

    // Valid ping with asset only (infers platform automatically)
    const ok2 = await worker.fetch(
      makeRequestWithCf(
        "https://ext-stats.chost.dev/v1/downloads/ping",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            version: "0.45.0",
            asset: "codexhost-0.45.0-windows-x64.exe",
            source: "github",
          }),
        },
        { country: "US" },
      ),
      env,
      makeCtx(),
    );
    assert.equal(ok2.status, 204);

    // Valid ping with r2 source
    const ok3 = await worker.fetch(
      makeRequestWithCf(
        "https://ext-stats.chost.dev/v1/downloads/ping",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            version: "0.45.0",
            asset: "codexhost-0.45.0-macos-arm64.dmg",
            source: "r2",
          }),
        },
        { country: "JP" },
      ),
      env,
      makeCtx(),
    );
    assert.equal(ok3.status, 204);

    const rows = db.sqlite
      .prepare(
        `SELECT day, version, asset, platform, source, channel, country, downloads
         FROM release_downloads_daily ORDER BY source ASC`,
      )
      .all()
      .map((r) => ({ ...r }));
    assert.equal(rows.length, 3);
    assert.deepEqual(rows[0], {
      day: "2026-12-13",
      version: "0.45.0",
      asset: "",
      platform: "macos-arm64",
      source: "cnb",
      channel: "app",
      country: "CN",
      downloads: 1,
    });
    assert.deepEqual(rows[1], {
      day: "2026-12-13",
      version: "0.45.0",
      asset: "codexhost-0.45.0-windows-x64.exe",
      platform: "windows-x64",
      source: "github",
      channel: "app",
      country: "US",
      downloads: 1,
    });
    assert.deepEqual(rows[2], {
      day: "2026-12-13",
      version: "0.45.0",
      asset: "codexhost-0.45.0-macos-arm64.dmg",
      platform: "macos-arm64",
      source: "r2",
      channel: "app",
      country: "JP",
      downloads: 1,
    });
  });
});

test("buildReleaseDownloadUrl supports github, cnb, and versioned r2 while rejecting r2 latest", () => {
  assert.equal(
    buildReleaseDownloadUrl("r2", "v0.49.0", "codexhost-0.49.0-macos-arm64.dmg"),
    "https://dl.chost.dev/releases/v0.49.0/codexhost-0.49.0-macos-arm64.dmg",
  );
  assert.throws(
    () => buildReleaseDownloadUrl("r2", "latest", "codexhost-0.49.0-macos-arm64.dmg"),
    /versioned release tag/i,
  );
  assert.equal(
    buildReleaseDownloadUrl("github", "latest", "codexhost-0.49.0-macos-arm64.dmg"),
    "https://github.com/BytePioneer-AI/codex-host/releases/latest/download/codexhost-0.49.0-macos-arm64.dmg",
  );
  assert.equal(
    buildReleaseDownloadUrl("cnb", "latest", "codexhost-0.49.0-macos-arm64.dmg"),
    "https://cnb.cool/BytePioneer-AI/codex-host/-/releases/latest/download/codexhost-0.49.0-macos-arm64.dmg",
  );
});

test("GET /dl/:tag/:asset strictly validates path/query and safely probes CNB and R2 mirrors", async () => {
  const db = createSqliteD1();
  const env = { STATS_DB: db };
  const originalFetch = globalThis.fetch;

  try {
    await withFakeNow(Date.parse("2026-12-13T11:00:00Z"), async () => {
      // Reject invalid paths, open-redirect attempts, traversal, and invalid ?source=
      for (const badUrl of [
        "https://ext-stats.chost.dev/dl",
        "https://ext-stats.chost.dev/dl/v0.45.0",
        "https://ext-stats.chost.dev/dl/v0.45.0/a/b",
        "https://ext-stats.chost.dev/dl/..%2Fv0.45.0/codexhost-0.45.0-macos-arm64.dmg",
        "https://ext-stats.chost.dev/dl/v0.45.0/..%2Fsecret.dmg",
        "https://ext-stats.chost.dev/dl/v0.45.0/evil.dmg",
        "https://ext-stats.chost.dev/dl/evil-tag/codexhost-0.45.0-macos-arm64.dmg",
        "https://ext-stats.chost.dev/dl/v0.45.0/codexhost-0.45.0-macos-arm64.dmg?source=evil",
      ]) {
        const res = await worker.fetch(new Request(badUrl), env, makeCtx());
        assert.equal(res.status, 400, `Expected 400 for ${badUrl}`);
      }

      // Overseas visitor with source=auto probes R2 (not CNB); when R2 returns 404 -> falls back to GitHub and caches negative result
      const probedUrls = [];
      globalThis.fetch = async (targetUrl, init) => {
        probedUrls.push(String(targetUrl));
        assert.equal(init?.headers?.Range, "bytes=0-0");
        return new Response("not found", { status: 404 });
      };

      const ctxUs = makeCtx();
      const usRes = await worker.fetch(
        makeRequestWithCf(
          "https://ext-stats.chost.dev/dl/v0.45.0/codexhost-0.45.0-macos-arm64.dmg",
          { headers: { "User-Agent": "Mozilla/5.0" } },
          { country: "US" },
        ),
        env,
        ctxUs,
      );
      await ctxUs.flush();
      assert.equal(usRes.status, 302);
      assert.equal(
        usRes.headers.get("location"),
        "https://github.com/BytePioneer-AI/codex-host/releases/download/v0.45.0/codexhost-0.45.0-macos-arm64.dmg",
      );
      assert.equal(usRes.headers.get("x-download-source"), "github");
      assert.deepEqual(probedUrls, [
        "https://dl.chost.dev/releases/v0.45.0/codexhost-0.45.0-macos-arm64.dmg",
      ]);

      // China visitor with source=auto for same asset probes CNB (404), reuses cached R2 negative result -> falls back to GitHub
      const ctxCnMiss1 = makeCtx();
      const cnMiss1 = await worker.fetch(
        makeRequestWithCf(
          "https://ext-stats.chost.dev/dl/v0.45.0/codexhost-0.45.0-macos-arm64.dmg",
          { headers: { "User-Agent": "Mozilla/5.0" } },
          { country: "CN" },
        ),
        env,
        ctxCnMiss1,
      );
      await ctxCnMiss1.flush();
      assert.equal(cnMiss1.status, 302);
      assert.equal(cnMiss1.headers.get("x-download-source"), "github");
      assert.deepEqual(probedUrls, [
        "https://dl.chost.dev/releases/v0.45.0/codexhost-0.45.0-macos-arm64.dmg",
        "https://cnb.cool/BytePioneer-AI/codex-host/-/releases/download/v0.45.0/codexhost-0.45.0-macos-arm64.dmg",
      ]);

      // Second CN request within 5 min hits negative caches for both CNB and R2 (no new probes)
      const ctxCnMiss2 = makeCtx();
      const cnMiss2 = await worker.fetch(
        makeRequestWithCf(
          "https://ext-stats.chost.dev/dl/v0.45.0/codexhost-0.45.0-macos-arm64.dmg",
          { headers: { "User-Agent": "curl/8.7.1" } },
          { country: "CN" },
        ),
        env,
        ctxCnMiss2,
      );
      await ctxCnMiss2.flush();
      assert.equal(cnMiss2.status, 302);
      assert.equal(cnMiss2.headers.get("x-download-source"), "github");
      assert.equal(probedUrls.length, 2);

      // Overseas visitor with /dl/latest/<asset> skips R2 (0 probes) because R2 has no /releases/latest/<asset>
      const ctxUsLatest = makeCtx();
      const usLatest = await worker.fetch(
        makeRequestWithCf(
          "https://ext-stats.chost.dev/dl/latest/codexhost-0.45.0-macos-arm64.dmg",
          { headers: { "User-Agent": "Mozilla/5.0" } },
          { country: "US" },
        ),
        env,
        ctxUsLatest,
      );
      await ctxUsLatest.flush();
      assert.equal(usLatest.status, 302);
      assert.equal(
        usLatest.headers.get("location"),
        "https://github.com/BytePioneer-AI/codex-host/releases/latest/download/codexhost-0.45.0-macos-arm64.dmg",
      );
      assert.equal(usLatest.headers.get("x-download-source"), "github");
      assert.equal(probedUrls.length, 2);

      // Explicit ?source=r2 with versioned tag redirects to R2 directly without probing
      const ctxExplicitR2 = makeCtx();
      const explicitR2 = await worker.fetch(
        makeRequestWithCf(
          "https://ext-stats.chost.dev/dl/v0.45.0/codexhost-0.45.0-macos-arm64.dmg?source=r2",
          { headers: { "User-Agent": "Mozilla/5.0" } },
          { country: "US" },
        ),
        env,
        ctxExplicitR2,
      );
      await ctxExplicitR2.flush();
      assert.equal(explicitR2.status, 302);
      assert.equal(
        explicitR2.headers.get("location"),
        "https://dl.chost.dev/releases/v0.45.0/codexhost-0.45.0-macos-arm64.dmg",
      );
      assert.equal(explicitR2.headers.get("x-download-source"), "r2");
      assert.equal(probedUrls.length, 2);

      // Explicit ?source=r2 with tag=latest safely falls back to GitHub (no broken R2 /releases/latest/<asset> URL)
      const ctxExplicitR2Latest = makeCtx();
      const explicitR2Latest = await worker.fetch(
        makeRequestWithCf(
          "https://ext-stats.chost.dev/dl/latest/codexhost-0.45.0-macos-arm64.dmg?source=r2",
          { headers: { "User-Agent": "Mozilla/5.0" } },
          { country: "US" },
        ),
        env,
        ctxExplicitR2Latest,
      );
      await ctxExplicitR2Latest.flush();
      assert.equal(explicitR2Latest.status, 302);
      assert.equal(
        explicitR2Latest.headers.get("location"),
        "https://github.com/BytePioneer-AI/codex-host/releases/latest/download/codexhost-0.45.0-macos-arm64.dmg",
      );
      assert.equal(explicitR2Latest.headers.get("x-download-source"), "github");
      assert.equal(probedUrls.length, 2);

      // Explicit ?source=cnb redirects to CNB directly without probing
      const ctxExplicitCnb = makeCtx();
      const explicitCnb = await worker.fetch(
        makeRequestWithCf(
          "https://ext-stats.chost.dev/dl/latest/codexhost-0.45.0-android.apk?source=cnb",
          { headers: { "User-Agent": "Mozilla/5.0" } },
          { country: "CN" },
        ),
        env,
        ctxExplicitCnb,
      );
      await ctxExplicitCnb.flush();
      assert.equal(explicitCnb.status, 302);
      assert.equal(
        explicitCnb.headers.get("location"),
        "https://cnb.cool/BytePioneer-AI/codex-host/-/releases/latest/download/codexhost-0.45.0-android.apk",
      );
      assert.equal(explicitCnb.headers.get("x-download-source"), "cnb");
      assert.equal(probedUrls.length, 2);

      // HEAD and bot/prefetch requests still 302 but do NOT increment D1
      const ctxHead = makeCtx();
      const headRes = await worker.fetch(
        makeRequestWithCf(
          "https://ext-stats.chost.dev/dl/v0.45.0/codexhost-0.45.0-macos-arm64.dmg?source=github",
          { method: "HEAD" },
          { country: "US" },
        ),
        env,
        ctxHead,
      );
      await ctxHead.flush();
      assert.equal(headRes.status, 302);

      const ctxBot = makeCtx();
      const botRes = await worker.fetch(
        makeRequestWithCf(
          "https://ext-stats.chost.dev/dl/v0.45.0/codexhost-0.45.0-macos-arm64.dmg?source=github",
          { headers: { "User-Agent": "Googlebot/2.1" } },
          { country: "US" },
        ),
        env,
        ctxBot,
      );
      await ctxBot.flush();
      assert.equal(botRes.status, 302);

      // Simulate CNB populated for v0.46.0 (206 Partial Content) -> CN visitor auto-routes to CNB without probing R2
      globalThis.fetch = async (targetUrl, init) => {
        probedUrls.push(String(targetUrl));
        assert.equal(init?.headers?.Range, "bytes=0-0");
        return new Response("x", {
          status: 206,
          headers: { "Content-Type": "application/octet-stream" },
        });
      };

      const ctxCnHit = makeCtx();
      const cnHit = await worker.fetch(
        makeRequestWithCf(
          "https://ext-stats.chost.dev/dl/v0.46.0/codexhost-0.46.0-windows-x64.exe",
          { headers: { "User-Agent": "Mozilla/5.0" } },
          { country: "CN" },
        ),
        env,
        ctxCnHit,
      );
      await ctxCnHit.flush();
      assert.equal(cnHit.status, 302);
      assert.equal(
        cnHit.headers.get("location"),
        "https://cnb.cool/BytePioneer-AI/codex-host/-/releases/download/v0.46.0/codexhost-0.46.0-windows-x64.exe",
      );
      assert.equal(cnHit.headers.get("x-download-source"), "cnb");
      assert.equal(
        probedUrls[probedUrls.length - 1],
        "https://cnb.cool/BytePioneer-AI/codex-host/-/releases/download/v0.46.0/codexhost-0.46.0-windows-x64.exe",
      );

      // Overseas visitor for v0.46.0 auto-routes to R2 (206 Partial Content)
      const ctxUsR2Hit = makeCtx();
      const usR2Hit = await worker.fetch(
        makeRequestWithCf(
          "https://ext-stats.chost.dev/dl/v0.46.0/codexhost-0.46.0-windows-x64.exe",
          { headers: { "User-Agent": "Mozilla/5.0" } },
          { country: "US" },
        ),
        env,
        ctxUsR2Hit,
      );
      await ctxUsR2Hit.flush();
      assert.equal(usR2Hit.status, 302);
      assert.equal(
        usR2Hit.headers.get("location"),
        "https://dl.chost.dev/releases/v0.46.0/codexhost-0.46.0-windows-x64.exe",
      );
      assert.equal(usR2Hit.headers.get("x-download-source"), "r2");
      assert.equal(
        probedUrls[probedUrls.length - 1],
        "https://dl.chost.dev/releases/v0.46.0/codexhost-0.46.0-windows-x64.exe",
      );

      // CN visitor when CNB 404s but R2 is available -> falls back from CNB to R2 before GitHub
      globalThis.fetch = async (targetUrl, init) => {
        const href = String(targetUrl);
        probedUrls.push(href);
        assert.equal(init?.headers?.Range, "bytes=0-0");
        if (href.startsWith("https://cnb.cool/")) {
          return new Response("not found", { status: 404 });
        }
        if (href.startsWith("https://dl.chost.dev/releases/")) {
          return new Response("x", {
            status: 206,
            headers: { "Content-Type": "application/octet-stream" },
          });
        }
        return new Response("not found", { status: 404 });
      };

      const ctxCnFallbackR2 = makeCtx();
      const cnFallbackR2 = await worker.fetch(
        makeRequestWithCf(
          "https://ext-stats.chost.dev/dl/v0.48.0/codexhost-0.48.0-macos-arm64.dmg",
          { headers: { "User-Agent": "Mozilla/5.0" } },
          { country: "CN" },
        ),
        env,
        ctxCnFallbackR2,
      );
      await ctxCnFallbackR2.flush();
      assert.equal(cnFallbackR2.status, 302);
      assert.equal(
        cnFallbackR2.headers.get("location"),
        "https://dl.chost.dev/releases/v0.48.0/codexhost-0.48.0-macos-arm64.dmg",
      );
      assert.equal(cnFallbackR2.headers.get("x-download-source"), "r2");

      // CNB_DOWNLOAD_MODE="off" + R2_DOWNLOAD_MODE="off" forces GitHub without probing
      const probesBeforeOff = probedUrls.length;
      const ctxOff = makeCtx();
      const offRes = await worker.fetch(
        makeRequestWithCf(
          "https://ext-stats.chost.dev/dl/v0.47.0/codexhost-0.47.0-linux-x64.tar.gz",
          { headers: { "User-Agent": "Mozilla/5.0" } },
          { country: "CN" },
        ),
        { ...env, CNB_DOWNLOAD_MODE: "off", R2_DOWNLOAD_MODE: "off" },
        ctxOff,
      );
      await ctxOff.flush();
      assert.equal(offRes.status, 302);
      assert.equal(offRes.headers.get("x-download-source"), "github");
      assert.equal(probedUrls.length, probesBeforeOff);

      // Verify exact D1 counts (HEAD and Googlebot excluded; curl included)
      const totalRow = db.sqlite
        .prepare(`SELECT SUM(downloads) AS total FROM release_downloads_daily`)
        .get();
      assert.equal(totalRow.total, 11);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("GET /v1/dashboard/overview and /dashboard expose release download summaries and breakdowns", async () => {
  const db = createSqliteD1();
  const env = { STATS_DB: db, DASHBOARD_TOKEN: "dl-dash-secret", CNB_DOWNLOAD_MODE: "on" };

  await withFakeNow(Date.parse("2026-12-12T10:00:00Z"), async () => {
    const ctx = makeCtx();
    const res = await worker.fetch(
      makeRequestWithCf(
        "https://ext-stats.chost.dev/dl/v0.45.0/codexhost-0.45.0-macos-arm64.dmg",
        { headers: { "User-Agent": "Mozilla/5.0" } },
        { country: "CN" },
      ),
      env,
      ctx,
    );
    await ctx.flush();
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("x-download-source"), "cnb");
  });

  await withFakeNow(Date.parse("2026-12-13T10:00:00Z"), async () => {
    const ctxWeb = makeCtx();
    await worker.fetch(
      makeRequestWithCf(
        "https://ext-stats.chost.dev/dl/v0.45.0/codexhost-0.45.0-windows-x64.exe?source=github",
        { headers: { "User-Agent": "Mozilla/5.0" } },
        { country: "US" },
      ),
      env,
      ctxWeb,
    );
    await ctxWeb.flush();

    const ctxR2Web = makeCtx();
    await worker.fetch(
      makeRequestWithCf(
        "https://ext-stats.chost.dev/dl/v0.45.0/codexhost-0.45.0-macos-arm64.dmg?source=r2",
        { headers: { "User-Agent": "Mozilla/5.0" } },
        { country: "JP" },
      ),
      env,
      ctxR2Web,
    );
    await ctxR2Web.flush();

    const pingRes = await worker.fetch(
      makeRequestWithCf(
        "https://ext-stats.chost.dev/v1/downloads/ping",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            version: "0.45.0",
            platform: "macos-arm64",
            asset: "codexhost-0.45.0-macos-arm64.dmg",
            source: "cnb",
          }),
        },
        { country: "CN" },
      ),
      env,
      makeCtx(),
    );
    assert.equal(pingRes.status, 204);

    const overviewRes = await worker.fetch(
      new Request("https://ext-stats.chost.dev/v1/dashboard/overview?days=7", {
        headers: { Authorization: "Bearer dl-dash-secret" },
      }),
      env,
      makeCtx(),
    );
    assert.equal(overviewRes.status, 200);
    const overview = await overviewRes.json();

    assert.deepEqual(overview.downloads.summary, {
      totalDownloads: 4,
      rangeDownloads: 4,
      todayDownloads: 3,
      githubTotal: 1,
      cnbTotal: 2,
      r2Total: 1,
      webTotal: 3,
      appTotal: 1,
      githubRange: 1,
      cnbRange: 2,
      r2Range: 1,
      webRange: 3,
      appRange: 1,
    });
    assert.deepEqual(overview.downloads.breakdowns.versions.range, [
      { dim: "0.45.0", count: 4 },
    ]);
    assert.deepEqual(overview.downloads.breakdowns.sources.range, [
      { dim: "cnb", count: 2 },
      { dim: "github", count: 1 },
      { dim: "r2", count: 1 },
    ]);
    assert.deepEqual(overview.downloads.breakdowns.channels.range, [
      { dim: "web", count: 3 },
      { dim: "app", count: 1 },
    ]);
    assert.deepEqual(overview.downloads.breakdowns.platforms.range, [
      { dim: "macos-arm64", count: 3 },
      { dim: "windows-x64", count: 1 },
    ]);
    assert.deepEqual(overview.downloads.breakdowns.countries.range, [
      { dim: "CN", count: 2 },
      { dim: "JP", count: 1 },
      { dim: "US", count: 1 },
    ]);
    const todaySeries = overview.downloads.series.find((p) => p.day === "2026-12-13");
    assert.equal(todaySeries.r2, 1);

    const htmlRes = await worker.fetch(
      new Request("https://ext-stats.chost.dev/dashboard"),
      env,
      makeCtx(),
    );
    const html = await htmlRes.text();
    assert.ok(html.includes('id="sec-downloads"'));
    assert.ok(html.includes("Release Downloads / 安装包下载"));
    assert.ok(html.includes("Cloudflare R2 (dl.chost.dev)"));
  });
});

test("GET /release/latest.json merges GitHub, R2, and CNB by highest SemVer, strips Origin upstream, and caches 5m", async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  const sha = "a".repeat(64);
  const sha2 = "b".repeat(64);
  const sha3 = "c".repeat(64);

  const cacheStore = new Map();
  globalThis.caches = {
    default: {
      async match(req) {
        const hit = cacheStore.get(req.url);
        return hit ? hit.clone() : undefined;
      },
      async put(req, res) {
        cacheStore.set(req.url, res.clone());
      },
    },
  };

  try {
    // 1. All 3 sources at v0.46.0 -> GitHub wins tie, enriched with R2/CNB sha256 + starsCount; Edge Cache serves repeat calls
    let fetchCount = 0;
    globalThis.fetch = async (targetUrl, init = {}) => {
      fetchCount += 1;
      const urlStr = String(targetUrl);
      assert.equal(init.headers?.Origin, undefined);
      assert.equal(init.headers?.origin, undefined);
      if (urlStr.endsWith("/releases/latest")) {
        return Response.json({
          tag_name: "v0.46.0",
          html_url: "https://github.com/BytePioneer-AI/codex-host/releases/tag/v0.46.0",
          published_at: "2026-12-14T01:00:00Z",
          draft: false,
          prerelease: false,
          assets: [
            { name: "codexhost-0.46.0-macos-arm64.dmg", size: 73000000 },
            { name: "release-manifest.json", size: 1024 },
          ],
        });
      }
      if (urlStr.endsWith("/repos/BytePioneer-AI/codex-host")) {
        return Response.json({ stargazers_count: 4200 });
      }
      if (urlStr === "https://dl.chost.dev/releases/latest/release-manifest.json") {
        return Response.json({
          schemaVersion: 1,
          tagName: "v0.46.0",
          version: "0.46.0",
          publishedAt: "2026-12-14T01:01:00Z",
          prerelease: false,
          assets: [{ name: "codexhost-0.46.0-macos-arm64.dmg", size: 73000000, sha256: sha }],
        });
      }
      if (urlStr.includes("cnb.cool")) {
        return Response.json({
          schemaVersion: 1,
          tagName: "v0.46.0",
          version: "0.46.0",
          publishedAt: "2026-12-14T01:02:00Z",
          prerelease: false,
          assets: [{ name: "codexhost-0.46.0-macos-arm64.dmg", size: 73000000, sha256: sha }],
        });
      }
      return new Response("not found", { status: 404 });
    };

    const ctx1 = makeCtx();
    const res1 = await worker.fetch(
      new Request("https://ext-stats.chost.dev/release/latest.json", {
        headers: { Origin: "https://chost.dev" },
      }),
      {},
      ctx1,
    );
    await ctx1.flush();
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get("access-control-allow-origin"), "*");
    assert.equal(res1.headers.get("cache-control"), "public, max-age=300, s-maxage=300");
    const body1 = await res1.json();
    assert.deepEqual(body1, {
      schemaVersion: 1,
      tagName: "v0.46.0",
      version: "0.46.0",
      publishedAt: "2026-12-14T01:00:00Z",
      releaseUrl: "https://github.com/BytePioneer-AI/codex-host/releases/tag/v0.46.0",
      starsCount: 4200,
      source: "github",
      assets: [{ name: "codexhost-0.46.0-macos-arm64.dmg", size: 73000000, sha256: sha }],
    });
    assert.equal(fetchCount, 4);

    // Cached repeat call triggers 0 upstream fetches
    const resCached = await worker.fetch(
      new Request("https://ext-stats.chost.dev/release/latest.json"),
      {},
      makeCtx(),
    );
    assert.equal(resCached.status, 200);
    assert.equal(fetchCount, 4);

    // 2. GitHub fails + R2 fails + CNB has v0.46.1 -> falls back cleanly to CNB without starsCount
    cacheStore.clear();
    globalThis.fetch = async (targetUrl) => {
      const urlStr = String(targetUrl);
      if (urlStr.includes("cnb.cool")) {
        return Response.json({
          schemaVersion: 1,
          tagName: "v0.46.1",
          version: "0.46.1",
          publishedAt: "2026-12-14T03:00:00Z",
          prerelease: false,
          assets: [{ name: "codexhost-0.46.1-windows-x64.exe", size: 50600000, sha256: sha2 }],
        });
      }
      return new Response("rate limited", { status: 403 });
    };

    const ctx2 = makeCtx();
    const res2 = await worker.fetch(
      new Request("https://ext-stats.chost.dev/release/latest.json"),
      {},
      ctx2,
    );
    await ctx2.flush();
    assert.equal(res2.status, 200);
    const body2 = await res2.json();
    assert.equal(body2.tagName, "v0.46.1");
    assert.equal(body2.source, "cnb");
    assert.equal("starsCount" in body2, false);
    assert.deepEqual(body2.assets, [
      { name: "codexhost-0.46.1-windows-x64.exe", size: 50600000, sha256: sha2 },
    ]);

    // 3. R2 has highest SemVer (v0.47.0) ahead of GitHub (v0.46.0) and CNB (v0.46.1) -> R2 wins
    cacheStore.clear();
    globalThis.fetch = async (targetUrl) => {
      const urlStr = String(targetUrl);
      if (urlStr === "https://dl.chost.dev/releases/latest/release-manifest.json") {
        return Response.json({
          schemaVersion: 1,
          tagName: "v0.47.0",
          version: "0.47.0",
          publishedAt: "2026-12-15T01:00:00Z",
          prerelease: false,
          assets: [{ name: "codexhost-0.47.0-macos-arm64.dmg", size: 74000000, sha256: sha3 }],
        });
      }
      if (urlStr.includes("cnb.cool")) {
        return Response.json({
          schemaVersion: 1,
          tagName: "v0.46.1",
          version: "0.46.1",
          publishedAt: "2026-12-14T03:00:00Z",
          prerelease: false,
          assets: [{ name: "codexhost-0.46.1-windows-x64.exe", size: 50600000, sha256: sha2 }],
        });
      }
      return new Response("err", { status: 502 });
    };

    const ctxR2Win = makeCtx();
    const resR2Win = await worker.fetch(
      new Request("https://ext-stats.chost.dev/release/latest.json"),
      {},
      ctxR2Win,
    );
    await ctxR2Win.flush();
    assert.equal(resR2Win.status, 200);
    const bodyR2Win = await resR2Win.json();
    assert.equal(bodyR2Win.tagName, "v0.47.0");
    assert.equal(bodyR2Win.source, "r2");
    assert.deepEqual(bodyR2Win.assets, [
      { name: "codexhost-0.47.0-macos-arm64.dmg", size: 74000000, sha256: sha3 },
    ]);

    // 4. Direct selectLatestRelease tie-breaking: R2 + CNB equal SemVer without GitHub -> R2 wins and merges CNB sha256
    const tiedMirror = selectLatestRelease({
      r2Manifest: {
        schemaVersion: 1,
        tagName: "v0.48.0",
        publishedAt: "",
        prerelease: false,
        assets: [{ name: "codexhost-0.48.0-macos-arm64.dmg", size: 75000000 }],
      },
      cnbManifest: {
        schemaVersion: 1,
        tagName: "v0.48.0",
        publishedAt: "2026-12-16T00:00:00Z",
        prerelease: false,
        assets: [{ name: "codexhost-0.48.0-macos-arm64.dmg", size: 75000000, sha256: sha3 }],
      },
    });
    assert.equal(tiedMirror.source, "r2");
    assert.equal(tiedMirror.publishedAt, "2026-12-16T00:00:00Z");
    assert.equal(tiedMirror.assets[0].sha256, sha3);

    // 5. All upstream sources fail -> 503 with no-store
    cacheStore.clear();
    globalThis.fetch = async () => new Response("err", { status: 502 });
    const res3 = await worker.fetch(
      new Request("https://ext-stats.chost.dev/release/latest.json"),
      {},
      makeCtx(),
    );
    assert.equal(res3.status, 503);
    assert.equal(res3.headers.get("cache-control"), "no-store");

    // 6. POST not allowed -> 405
    const res4 = await worker.fetch(
      new Request("https://ext-stats.chost.dev/release/latest.json", { method: "POST" }),
      {},
      makeCtx(),
    );
    assert.equal(res4.status, 405);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.caches = originalCaches;
  }
});

test("GET /install.sh proxies macOS installer script with 5m Edge Cache and rejects invalid upstream body", async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  const cacheStore = new Map();
  globalThis.caches = {
    default: {
      async match(req) {
        const hit = cacheStore.get(req.url);
        return hit ? hit.clone() : undefined;
      },
      async put(req, res) {
        cacheStore.set(req.url, res.clone());
      },
    },
  };

  try {
    let calls = 0;
    globalThis.fetch = async (targetUrl) => {
      calls += 1;
      assert.equal(
        String(targetUrl),
        "https://raw.githubusercontent.com/BytePioneer-AI/codex-host/main/scripts/install-macos.sh",
      );
      return new Response("#!/usr/bin/env bash\necho ok\n", { status: 200 });
    };

    const ctx = makeCtx();
    const res1 = await worker.fetch(
      new Request("https://ext-stats.chost.dev/install.sh"),
      {},
      ctx,
    );
    await ctx.flush();
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get("content-type"), "text/x-shellscript; charset=utf-8");
    assert.equal(res1.headers.get("cache-control"), "public, max-age=300, s-maxage=300");
    assert.equal(await res1.text(), "#!/usr/bin/env bash\necho ok\n");
    assert.equal(calls, 1);

    // Repeat served from Edge Cache
    const res2 = await worker.fetch(
      new Request("https://ext-stats.chost.dev/install.sh"),
      {},
      makeCtx(),
    );
    assert.equal(res2.status, 200);
    assert.equal(calls, 1);

    // Reject non-shebang error HTML from upstream
    cacheStore.clear();
    globalThis.fetch = async () => new Response("<html>error</html>", { status: 200 });
    const res3 = await worker.fetch(
      new Request("https://ext-stats.chost.dev/install.sh"),
      {},
      makeCtx(),
    );
    assert.equal(res3.status, 503);
    assert.equal(res3.headers.get("cache-control"), "no-store");

    // POST not allowed -> 405
    const res4 = await worker.fetch(
      new Request("https://ext-stats.chost.dev/install.sh", { method: "POST" }),
      {},
      makeCtx(),
    );
    assert.equal(res4.status, 405);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.caches = originalCaches;
  }
});

test("GET /dl/latest/<unversioned-asset> resolves exact versioned asset via latest metadata, supports D1 stale fallback, and avoids 404 when upstream fails", async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  const cacheStore = new Map();
  globalThis.caches = {
    default: {
      async match(req) {
        const hit = cacheStore.get(req.url);
        return hit ? hit.clone() : undefined;
      },
      async put(req, res) {
        cacheStore.set(req.url, res.clone());
      },
    },
  };

  const db = createSqliteD1();
  const env = { STATS_DB: db };

  try {
    await withFakeNow(Date.parse("2026-12-17T12:00:00Z"), async () => {
      // 1. Upstream provides v0.48.1 -> unversioned /dl/latest/codexhost-macos-arm64.dmg resolves to codexhost-0.48.1-macos-arm64.dmg and routes CNB when available
      globalThis.fetch = async (targetUrl, init) => {
        const href = String(targetUrl);
        if (href.endsWith("/releases/latest")) {
          return Response.json({
            tag_name: "v0.48.1",
            html_url: "https://github.com/BytePioneer-AI/codex-host/releases/tag/v0.48.1",
            published_at: "2026-12-16T17:37:00Z",
            draft: false,
            prerelease: false,
            assets: [
              { name: "codexhost-0.48.1-macos-arm64.dmg", size: 75501620 },
              { name: "codexhost-0.48.1-windows-x64.exe", size: 52865298 },
            ],
          });
        }
        if (href.endsWith("/repos/BytePioneer-AI/codex-host")) {
          return Response.json({ stargazers_count: 4221 });
        }
        if (init?.headers?.Range === "bytes=0-0" && href.includes("cnb.cool")) {
          return new Response("x", { status: 206, headers: { "Content-Type": "application/octet-stream" } });
        }
        return new Response("not found", { status: 404 });
      };

      const ctx1 = makeCtx();
      const dlRes = await worker.fetch(
        makeRequestWithCf(
          "https://ext-stats.chost.dev/dl/latest/codexhost-macos-arm64.dmg",
          { headers: { "User-Agent": "Mozilla/5.0" } },
          { country: "CN" },
        ),
        env,
        ctx1,
      );
      await ctx1.flush();
      assert.equal(dlRes.status, 302);
      assert.equal(
        dlRes.headers.get("location"),
        "https://cnb.cool/BytePioneer-AI/codex-host/-/releases/download/v0.48.1/codexhost-0.48.1-macos-arm64.dmg",
      );
      assert.equal(dlRes.headers.get("x-download-source"), "cnb");

      const dlRow = db.sqlite
        .prepare(`SELECT version, asset, source FROM release_downloads_daily LIMIT 1`)
        .get();
      assert.deepEqual({ ...dlRow }, {
        version: "0.48.1",
        asset: "codexhost-0.48.1-macos-arm64.dmg",
        source: "cnb",
      });

      // 2. When Edge Cache is cleared and all upstreams fail, D1 stale fallback serves /release/latest.json with 30s TTL
      cacheStore.clear();
      globalThis.fetch = async () => new Response("rate limited", { status: 403 });
      const staleRes = await worker.fetch(
        new Request("https://ext-stats.chost.dev/release/latest.json"),
        env,
        makeCtx(),
      );
      assert.equal(staleRes.status, 200);
      assert.equal(staleRes.headers.get("cache-control"), "public, max-age=30, s-maxage=30");
      assert.equal((await staleRes.json()).tagName, "v0.48.1");

      // 3. With empty DB + empty cache + all upstreams failing, unversioned /dl/latest/<asset> redirects to releases/latest landing page (not a 404 asset URL)
      const emptyDb = createSqliteD1();
      const ctxFallback = makeCtx();
      const fallbackRes = await worker.fetch(
        makeRequestWithCf(
          "https://ext-stats.chost.dev/dl/latest/codexhost-macos-arm64.dmg",
          { headers: { "User-Agent": "Mozilla/5.0" } },
          { country: "US" },
        ),
        { STATS_DB: emptyDb },
        ctxFallback,
      );
      await ctxFallback.flush();
      assert.equal(fallbackRes.status, 302);
      assert.equal(
        fallbackRes.headers.get("location"),
        "https://github.com/BytePioneer-AI/codex-host/releases/latest",
      );
    });
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.caches = originalCaches;
  }
});
