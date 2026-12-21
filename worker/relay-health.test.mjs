import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker, { resetSyncState } from "./worker.js";
import {
  applyProbeResultsToState,
  buildRelayHealthResponse,
  classifyHourlyBucket,
  classifyProbeResponse,
  DEFAULT_FALLBACK_RELAY_NODE,
  DEFAULT_RELAY_NODES_URL,
  fetchOfficialRelayCatalog,
  filterOfficialRelayNodes,
  isSafePublicHttpsUrl,
  probeSingleRelayNode,
  runRelayHealthProbe,
  utcHourIndex,
} from "./relay-health.js";

const SCHEMA_SQL = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");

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

function createMockKv(initial = {}) {
  const store = new Map(Object.entries(initial));
  const stats = { getCalls: 0, putCalls: 0 };
  return {
    store,
    stats,
    async get(key) {
      stats.getCalls += 1;
      return store.has(key) ? store.get(key) : null;
    },
    async put(key, value) {
      stats.putCalls += 1;
      store.set(key, value);
    },
  };
}

function createMockEdgeCache() {
  const entries = new Map();
  const stats = { matchCalls: 0, putCalls: 0, keys: [] };
  return {
    entries,
    stats,
    async match(request) {
      stats.matchCalls += 1;
      const key = typeof request === "string" ? request : request.url;
      const cached = entries.get(key);
      return cached ? cached.clone() : undefined;
    },
    async put(request, response) {
      stats.putCalls += 1;
      const key = typeof request === "string" ? request : request.url;
      stats.keys.push(key);
      entries.set(key, response.clone());
    },
  };
}

function makeCtx() {
  const pending = [];
  return {
    waitUntil(promise) {
      pending.push(Promise.resolve(promise));
    },
    async flush() {
      await Promise.all(pending);
    },
  };
}

async function withMockedGlobals({ fetchImpl, cachesValue, nowMs }, fn) {
  const originalFetch = globalThis.fetch;
  const hasCaches = Object.hasOwn(globalThis, "caches");
  const originalCaches = globalThis.caches;
  const originalNow = Date.now;

  if (fetchImpl) globalThis.fetch = fetchImpl;
  if (cachesValue !== undefined) {
    Object.defineProperty(globalThis, "caches", {
      value: cachesValue,
      configurable: true,
      writable: true,
    });
  }
  if (typeof nowMs === "function") Date.now = nowMs;

  try {
    resetSyncState();
    return await fn();
  } finally {
    globalThis.fetch = originalFetch;
    if (cachesValue !== undefined) {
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
    Date.now = originalNow;
    resetSyncState();
  }
}

test("classifyProbeResponse classifies ok, degraded (soft_full/quota_draining/high load/slow RTT), down, and plain-text ok", () => {
  // Healthy JSON
  assert.equal(
    classifyProbeResponse({
      httpStatus: 200,
      contentType: "application/json",
      bodyText: JSON.stringify({ ok: true, accepting: true, load: 0.42 }),
      latencyMs: 120,
    }),
    "ok",
  );

  // Plain-text "ok"
  assert.equal(
    classifyProbeResponse({
      httpStatus: 200,
      contentType: "text/plain",
      bodyText: "ok\n",
      latencyMs: 80,
    }),
    "ok",
  );

  // Plain-text "ok" but slow RTT (>= 1500ms) -> degraded
  assert.equal(
    classifyProbeResponse({
      httpStatus: 200,
      contentType: "text/plain",
      bodyText: "ok",
      latencyMs: 1500,
    }),
    "degraded",
  );

  // soft_full / quota_draining / draining (accepting === false) -> degraded, NEVER down
  for (const reason of ["soft_full", "quota_draining", "draining"]) {
    assert.equal(
      classifyProbeResponse({
        httpStatus: 200,
        contentType: "application/json",
        bodyText: JSON.stringify({ ok: true, accepting: false, reason, load: 0.9 }),
        latencyMs: 90,
      }),
      "degraded",
      `reason ${reason} must classify as degraded`,
    );
  }

  // High load >= 0.85 -> degraded
  assert.equal(
    classifyProbeResponse({
      httpStatus: 200,
      contentType: "application/json",
      bodyText: JSON.stringify({ ok: true, accepting: true, load: 0.85 }),
      latencyMs: 50,
    }),
    "degraded",
  );

  // Slow RTT >= 1500ms -> degraded
  assert.equal(
    classifyProbeResponse({
      httpStatus: 200,
      contentType: "application/json",
      bodyText: JSON.stringify({ ok: true, accepting: true, load: 0.1 }),
      latencyMs: 1500,
    }),
    "degraded",
  );

  // JSON ok === false -> down
  assert.equal(
    classifyProbeResponse({
      httpStatus: 200,
      contentType: "application/json",
      bodyText: JSON.stringify({ ok: false }),
      latencyMs: 40,
    }),
    "down",
  );

  // Non-2xx / 5xx -> down
  assert.equal(classifyProbeResponse({ httpStatus: 500, bodyText: "error", latencyMs: 30 }), "down");
  assert.equal(classifyProbeResponse({ httpStatus: 503, bodyText: "unavailable", latencyMs: 30 }), "down");
  assert.equal(classifyProbeResponse({ httpStatus: 404, bodyText: "not found", latencyMs: 30 }), "down");
  assert.equal(classifyProbeResponse({ httpStatus: 302, bodyText: "", latencyMs: 30 }), "down");

  // Malformed JSON or unexpected HTML on 200 -> down
  assert.equal(
    classifyProbeResponse({
      httpStatus: 200,
      contentType: "application/json",
      bodyText: "{broken",
      latencyMs: 40,
    }),
    "down",
  );
  assert.equal(
    classifyProbeResponse({
      httpStatus: 200,
      contentType: "text/html",
      bodyText: "<html>bad gateway</html>",
      latencyMs: 40,
    }),
    "down",
  );
});

test("probeSingleRelayNode handles timeout, network error, slow RTT, and /healthz origin derivation", async () => {
  let currentNow = Date.parse("2026-12-21T12:00:00.000Z");
  const seenUrls = [];

  await withMockedGlobals(
    {
      fetchImpl: async (url, init) => {
        seenUrls.push({ url: String(url), accept: init?.headers?.Accept, redirect: init?.redirect });
        const href = String(url);
        if (href === "https://hk-1.ws.chost.dev/healthz") {
          currentNow += 1600;
          return Response.json({ ok: true, accepting: true, load: 0.2 });
        }
        if (href === "https://sg-1.ws.chost.dev/healthz") {
          throw new TypeError("fetch failed");
        }
        if (href === "https://slow-1.ws.chost.dev/healthz") {
          return new Promise((_resolve, reject) => {
            init.signal.addEventListener("abort", () => {
              reject(new DOMException("Aborted", "AbortError"));
            });
          });
        }
        return new Response("ok", { status: 200, headers: { "Content-Type": "text/plain" } });
      },
    },
    async () => {
      const slowRtt = await probeSingleRelayNode(
        { id: "hk-1", url: "https://hk-1.ws.chost.dev/custom/path?x=1" },
        { nowMs: () => currentNow },
      );
      assert.equal(slowRtt.status, "degraded");
      assert.equal(slowRtt.latencyMs, 1600);
      assert.deepEqual(seenUrls[0], {
        url: "https://hk-1.ws.chost.dev/healthz",
        accept: "application/json",
        redirect: "manual",
      });

      const netErr = await probeSingleRelayNode(
        { id: "sg-1", url: "https://sg-1.ws.chost.dev" },
        { nowMs: () => currentNow },
      );
      assert.equal(netErr.status, "down");

      const timedOut = await probeSingleRelayNode(
        { id: "slow-1", url: "https://slow-1.ws.chost.dev" },
        { timeoutMs: 15, nowMs: () => currentNow },
      );
      assert.equal(timedOut.status, "down");
    },
  );
});

test("Catalog filtering rejects community, plaintext http, and SSRF/private targets, and falls back on 404", async () => {
  // SSRF URL validator checks
  assert.equal(isSafePublicHttpsUrl("https://ws.chost.dev"), true);
  assert.equal(isSafePublicHttpsUrl("https://hk-1.ws.chost.dev:8443/v2"), true);
  for (const unsafeUrl of [
    "http://ws.chost.dev",
    "wss://ws.chost.dev",
    "https://localhost",
    "https://sub.localhost",
    "https://relay.local",
    "https://relay.internal",
    "https://metadata",
    "https://127.0.0.1",
    "https://10.0.0.1",
    "https://172.16.5.4",
    "https://172.31.255.255",
    "https://192.168.1.10",
    "https://169.254.169.254",
    "https://100.64.0.1",
    "https://0.0.0.0",
    "https://[::1]",
    "https://[fe80::1]",
    "https://[fc00::1]",
    "https://[fd12:3456::1]",
    "https://[::ffff:127.0.0.1]",
    "https://user:pass@ws.chost.dev",
    "not-a-url",
  ]) {
    assert.equal(isSafePublicHttpsUrl(unsafeUrl), false, `should reject ${unsafeUrl}`);
  }

  const filtered = filterOfficialRelayNodes([
    { id: "hk-1", url: "https://hk-1.ws.chost.dev/ws", region: "ap-east", label: "Hong Kong", tier: "official" },
    { id: "us-1", url: "https://us-1.ws.chost.dev", region: "us-west", label: "US West" }, // omitted tier defaults to official
    { id: "comm-1", url: "https://comm.example.com", region: "eu", label: "Community", tier: "community" },
    { id: "http-1", url: "http://plain.chost.dev", region: "us", label: "Plaintext" },
    { id: "ssrf-1", url: "https://127.0.0.1", region: "us", label: "Loopback" },
    { id: "ssrf-2", url: "https://169.254.169.254", region: "us", label: "Metadata" },
    { id: "bad id!", url: "https://bad-id.chost.dev", region: "us", label: "Bad ID" },
    { id: "hk-1", url: "https://dup.chost.dev", region: "ap-east", label: "Duplicate" },
  ]);
  assert.deepEqual(filtered, [
    { id: "hk-1", url: "https://hk-1.ws.chost.dev", region: "ap-east", label: "Hong Kong" },
    { id: "us-1", url: "https://us-1.ws.chost.dev", region: "us-west", label: "US West" },
  ]);

  // 404 from nodes.json falls back cleanly to official-default
  await withMockedGlobals(
    {
      fetchImpl: async (url) => {
        assert.equal(String(url), DEFAULT_RELAY_NODES_URL);
        return new Response("not found", { status: 404 });
      },
    },
    async () => {
      const result = await fetchOfficialRelayCatalog({});
      assert.equal(result.ok, true);
      assert.equal(result.fallback, true);
      assert.deepEqual(result.nodes, [DEFAULT_FALLBACK_RELAY_NODE]);
    },
  );

  // Empty nodes array also falls back cleanly to official-default
  await withMockedGlobals(
    {
      fetchImpl: async () => Response.json({ schemaVersion: 1, nodes: [] }),
    },
    async () => {
      const result = await fetchOfficialRelayCatalog({});
      assert.equal(result.ok, true);
      assert.equal(result.fallback, true);
      assert.deepEqual(result.nodes, [DEFAULT_FALLBACK_RELAY_NODE]);
    },
  );

  // Non-empty nodes.json takes precedence over fallback
  await withMockedGlobals(
    {
      fetchImpl: async () =>
        Response.json({
          schemaVersion: 1,
          nodes: [{ id: "hk-1", url: "https://hk-1.ws.chost.dev", region: "ap-east", label: "Hong Kong" }],
        }),
    },
    async () => {
      const result = await fetchOfficialRelayCatalog({});
      assert.equal(result.ok, true);
      assert.equal(result.fallback, false);
      assert.deepEqual(result.nodes, [
        { id: "hk-1", url: "https://hk-1.ws.chost.dev", region: "ap-east", label: "Hong Kong" },
      ]);
    },
  );
});

test("Hourly bucket aggregation, exact 24-element oldest->newest ordering, uptime24h, and >48h pruning", () => {
  assert.equal(classifyHourlyBucket(undefined), "unknown");
  assert.equal(classifyHourlyBucket({ ok: 0, degraded: 0, down: 0 }), "unknown");
  assert.equal(classifyHourlyBucket({ ok: 5, degraded: 0, down: 0 }), "ok");
  assert.equal(classifyHourlyBucket({ ok: 5, degraded: 1, down: 0 }), "degraded");
  assert.equal(classifyHourlyBucket({ ok: 2, degraded: 0, down: 1 }), "degraded"); // 33.3% down -> degraded
  assert.equal(classifyHourlyBucket({ ok: 1, degraded: 0, down: 1 }), "down"); // 50% down -> down
  assert.equal(classifyHourlyBucket({ ok: 0, degraded: 0, down: 3 }), "down"); // 100% down -> down

  const node = { id: "hk-1", region: "ap-east", label: "Hong Kong", url: "https://hk-1.ws.chost.dev" };
  const baseMs = Date.parse("2026-12-21T12:30:00.000Z");
  const hourMs = 3_600_000;

  let state = null;
  // Seed an old sample 50 hours ago (must be pruned when probing at baseMs)
  state = applyProbeResultsToState(state, [{ node, status: "down" }], baseMs - 50 * hourMs);
  // 23 hours ago (slot index 0): all ok
  state = applyProbeResultsToState(state, [{ node, status: "ok" }], baseMs - 23 * hourMs);
  // 2 hours ago (slot index 21): 2 ok + 1 down -> degraded
  state = applyProbeResultsToState(state, [{ node, status: "ok" }], baseMs - 2 * hourMs);
  state = applyProbeResultsToState(state, [{ node, status: "ok" }], baseMs - 2 * hourMs + 300_000);
  state = applyProbeResultsToState(state, [{ node, status: "down" }], baseMs - 2 * hourMs + 600_000);
  // 1 hour ago (slot index 22): 1 ok + 1 down -> down (>= 50%)
  state = applyProbeResultsToState(state, [{ node, status: "ok" }], baseMs - 1 * hourMs);
  state = applyProbeResultsToState(state, [{ node, status: "down" }], baseMs - 1 * hourMs + 300_000);
  // Current hour (slot index 23): 1 degraded + 1 ok (latest status is ok)
  state = applyProbeResultsToState(state, [{ node, status: "degraded" }], baseMs - 300_000);
  state = applyProbeResultsToState(state, [{ node, status: "ok" }], baseMs);

  // Verify bucket >48h old was pruned from stored state
  const oldHourKey = String(utcHourIndex(baseMs - 50 * hourMs));
  assert.equal(Object.hasOwn(state.nodes["hk-1"].buckets, oldHourKey), false);

  const response = buildRelayHealthResponse(state, baseMs);
  assert.equal(response.schemaVersion, 1);
  assert.equal(response.generatedAt, "2026-12-21T12:30:00.000Z");
  assert.equal(response.bucketSeconds, 3600);
  assert.equal(response.buckets, 24);
  assert.equal(response.nodes.length, 1);

  const hk = response.nodes[0];
  assert.equal(hk.id, "hk-1");
  assert.equal(hk.region, "ap-east");
  assert.equal(hk.label, "Hong Kong");
  assert.equal(hk.status, "ok"); // latest sample was ok
  assert.equal(hk.buckets.length, 24);
  assert.equal(hk.buckets[0], "ok"); // 23h ago
  for (let i = 1; i <= 20; i += 1) {
    assert.equal(hk.buckets[i], "unknown", `slot ${i} should be unknown`);
  }
  assert.equal(hk.buckets[21], "degraded"); // 2h ago (1/3 down)
  assert.equal(hk.buckets[22], "down"); // 1h ago (1/2 down)
  assert.equal(hk.buckets[23], "degraded"); // current hour (1 degraded + 1 ok)

  // Total samples in 24h window: 1 (h-23) + 3 (h-2) + 2 (h-1) + 2 (h0) = 8; non-down = 6 -> 0.75
  assert.equal(hk.uptime24h, 0.75);

  // 30 hours later with no new samples -> all 24 buckets unknown, uptime24h === null, status === "unknown"
  const staleResponse = buildRelayHealthResponse(state, baseMs + 30 * hourMs);
  assert.equal(staleResponse.nodes[0].status, "unknown");
  assert.equal(staleResponse.nodes[0].uptime24h, null);
  assert.deepEqual(staleResponse.nodes[0].buckets, Array(24).fill("unknown"));
});

test("GET/HEAD/OPTIONS /v1/relay/health.json serves empty 200 initially, D1-backed 24h history with CORS and Edge Cache, and KV fallback", async () => {
  const db = createSqliteD1();
  const edgeCache = createMockEdgeCache();
  let currentNow = Date.parse("2026-12-21T12:30:00.000Z");

  await withMockedGlobals(
    {
      cachesValue: { default: edgeCache },
      nowMs: () => currentNow,
      fetchImpl: async (url) => {
        const href = String(url);
        if (href === DEFAULT_RELAY_NODES_URL) {
          return Response.json({
            schemaVersion: 1,
            nodes: [
              { id: "hk-1", url: "https://hk-1.ws.chost.dev", region: "ap-east", label: "Hong Kong" },
              { id: "us-1", url: "https://us-1.ws.chost.dev", region: "us-west", label: "US West" },
            ],
          });
        }
        if (href === "https://hk-1.ws.chost.dev/healthz") {
          return Response.json({ ok: true, accepting: true, load: 0.25 });
        }
        if (href === "https://us-1.ws.chost.dev/healthz") {
          return Response.json({ ok: true, accepting: false, reason: "soft_full", load: 0.92 });
        }
        throw new Error(`Unexpected fetch: ${href}`);
      },
    },
    async () => {
      const env = { STATS_DB: db };

      // 1. OPTIONS CORS preflight
      const optRes = await worker.fetch(
        new Request("https://ext-stats.chost.dev/v1/relay/health.json", { method: "OPTIONS" }),
        env,
      );
      assert.equal(optRes.status, 204);
      assert.equal(optRes.headers.get("Access-Control-Allow-Origin"), "*");

      // 2. Non-GET/HEAD -> 405
      const postRes = await worker.fetch(
        new Request("https://ext-stats.chost.dev/v1/relay/health.json", { method: "POST" }),
        env,
      );
      assert.equal(postRes.status, 405);
      assert.equal(postRes.headers.get("Allow"), "GET, HEAD, OPTIONS");

      // 3. Empty state (before any probe runs) returns 200 with nodes: [] cleanly
      const ctxEmpty = makeCtx();
      const emptyRes = await worker.fetch(
        new Request("https://ext-stats.chost.dev/v1/relay/health.json"),
        env,
        ctxEmpty,
      );
      await ctxEmpty.flush();
      assert.equal(emptyRes.status, 200);
      assert.equal(emptyRes.headers.get("Access-Control-Allow-Origin"), "*");
      assert.equal(emptyRes.headers.get("Cache-Control"), "public, max-age=60, s-maxage=60");
      assert.deepEqual(await emptyRes.json(), {
        schemaVersion: 1,
        generatedAt: "2026-12-21T12:30:00.000Z",
        bucketSeconds: 3600,
        buckets: 24,
        nodes: [],
      });

      // 4. Run probe and clear edge cache -> GET returns 24-bucket health data from D1
      edgeCache.entries.clear();
      const probeSummary = await runRelayHealthProbe(env, { nowMs: () => currentNow });
      assert.equal(probeSummary.ok, true);
      assert.equal(probeSummary.probedCount, 2);

      const ctx1 = makeCtx();
      const res1 = await worker.fetch(
        new Request("https://ext-stats.chost.dev/v1/relay/health.json?v=1"),
        env,
        ctx1,
      );
      await ctx1.flush();
      assert.equal(res1.status, 200);
      assert.equal(res1.headers.get("Access-Control-Allow-Origin"), "*");
      assert.equal(res1.headers.get("Cache-Control"), "public, max-age=60, s-maxage=60");
      const body1 = await res1.json();
      assert.equal(body1.schemaVersion, 1);
      assert.equal(body1.bucketSeconds, 3600);
      assert.equal(body1.buckets, 24);
      assert.equal(body1.nodes.length, 2);
      assert.equal(body1.nodes[0].id, "hk-1");
      assert.equal(body1.nodes[0].status, "ok");
      assert.equal(body1.nodes[0].uptime24h, 1);
      assert.equal(body1.nodes[0].buckets.length, 24);
      assert.equal(body1.nodes[0].buckets[23], "ok");
      assert.equal(body1.nodes[1].id, "us-1");
      assert.equal(body1.nodes[1].status, "degraded");
      assert.equal(body1.nodes[1].uptime24h, 1);
      assert.equal(body1.nodes[1].buckets[23], "degraded");

      // 5. Repeat GET with different query string hits Edge Cache (normalized key)
      assert.equal(
        edgeCache.stats.keys[edgeCache.stats.keys.length - 1],
        "https://ext-stats.chost.dev/v1/relay/health.json",
      );
      const resCached = await worker.fetch(
        new Request("https://ext-stats.chost.dev/v1/relay/health.json?v=2"),
        {}, // Even without DB binding, Edge Cache serves the response
      );
      assert.equal(resCached.status, 200);
      assert.deepEqual(await resCached.json(), body1);

      // 6. HEAD returns 200 with headers and empty body
      const headRes = await worker.fetch(
        new Request("https://ext-stats.chost.dev/v1/relay/health.json", { method: "HEAD" }),
        env,
      );
      assert.equal(headRes.status, 200);
      assert.equal(headRes.headers.get("Access-Control-Allow-Origin"), "*");
      assert.equal(headRes.headers.get("Cache-Control"), "public, max-age=60, s-maxage=60");
      assert.equal(await headRes.text(), "");

      // 7. KV-only fallback works when STATS_DB is unset
      edgeCache.entries.clear();
      const kv = createMockKv();
      await runRelayHealthProbe({ STATS_KV: kv }, { nowMs: () => currentNow });
      assert.equal(kv.stats.putCalls, 1);
      const kvRes = await worker.fetch(
        new Request("https://ext-stats.chost.dev/v1/relay/health.json"),
        { STATS_KV: kv },
      );
      assert.equal(kvRes.status, 200);
      const kvBody = await kvRes.json();
      assert.equal(kvBody.nodes.length, 2);
      assert.equal(kvBody.nodes[0].status, "ok");
    },
  );
});

test("Scheduled Cron runs relay health probe alongside sync and isolates relay probe failures", async () => {
  const db = createSqliteD1();
  const sources = [{ id: "ext-a", repository: "https://github.com/org/ext-a" }];
  const catalog = [
    {
      id: "ext-a",
      downloadUrl: "https://github.com/org/ext-a/releases/download/v1.0.0/ext-a.zip",
    },
  ];
  let currentNow = Date.parse("2026-12-21T13:00:00.000Z");

  // Case 1: Relay probe fails completely (network throw), extension sync still succeeds cleanly!
  await withMockedGlobals(
    {
      nowMs: () => currentNow,
      fetchImpl: async (url, init) => {
        const href = String(url);
        if (href === DEFAULT_RELAY_NODES_URL) {
          throw new Error("Simulated relay catalog outage");
        }
        if (href === "https://api.github.com/graphql") {
          const { query } = JSON.parse(init.body);
          if (query.includes("query RegistryState")) {
            return Response.json({
              data: {
                repository: {
                  sources: {
                    entries: sources.map((s) => ({
                      name: `${s.id}.json`,
                      type: "blob",
                      object: { text: JSON.stringify(s) },
                    })),
                  },
                  catalog: {
                    text: JSON.stringify({ schemaVersion: 2, extensions: catalog }),
                  },
                },
              },
            });
          }
          return Response.json({
            data: {
              r0: {
                latestRelease: {
                  isDraft: false,
                  isPrerelease: false,
                  publishedAt: "2026-12-01T00:00:00Z",
                  releaseAssets: {
                    nodes: [
                      {
                        name: "ext-a.zip",
                        downloadUrl: "https://github.com/org/ext-a/releases/download/v1.0.0/ext-a.zip",
                      },
                    ],
                  },
                },
                defaultBranchRef: { target: { oid: "a".repeat(40) } },
              },
            },
          });
        }
        throw new Error(`Unexpected fetch: ${href}`);
      },
    },
    async () => {
      const env = { GITHUB_TOKEN: "ghp_test_token", STATS_DB: db };
      const ctx = makeCtx();
      await worker.scheduled({}, env, ctx);
      await assert.doesNotReject(() => ctx.flush());

      const healthRes = await worker.fetch(new Request("https://ext-stats.chost.dev/health"), env);
      const health = await healthRes.json();
      assert.equal(health.ok, true);
      assert.equal(health.sync.ok, true);
      assert.equal(health.sync.sourceCount, 1);

      const relayRes = await worker.fetch(
        new Request("https://ext-stats.chost.dev/v1/relay/health.json"),
        env,
      );
      assert.equal(relayRes.status, 200);
      assert.deepEqual((await relayRes.json()).nodes, []);
    },
  );

  // Case 2: Relay catalog returns 404 -> falls back to official-default, then switches cleanly when nodes.json is published
  let catalogPublished = false;
  await withMockedGlobals(
    {
      nowMs: () => currentNow,
      fetchImpl: async (url) => {
        const href = String(url);
        if (href === DEFAULT_RELAY_NODES_URL) {
          if (!catalogPublished) return new Response("not found", { status: 404 });
          return Response.json({
            schemaVersion: 1,
            nodes: [{ id: "hk-1", url: "https://hk-1.ws.chost.dev", region: "ap-east", label: "Hong Kong" }],
          });
        }
        if (href === "https://ws.chost.dev/healthz") {
          return new Response("ok", { status: 200, headers: { "Content-Type": "text/plain" } });
        }
        if (href === "https://hk-1.ws.chost.dev/healthz") {
          return Response.json({ ok: true, accepting: true, load: 0.1 });
        }
        if (href === "https://api.github.com/graphql") {
          return new Response("ignored", { status: 500 });
        }
        throw new Error(`Unexpected fetch: ${href}`);
      },
    },
    async () => {
      const env = { STATS_DB: db };
      const ctx1 = makeCtx();
      await worker.scheduled({}, env, ctx1);
      await ctx1.flush();

      const resFallback = await worker.fetch(
        new Request("https://ext-stats.chost.dev/v1/relay/health.json"),
        env,
      );
      const bodyFallback = await resFallback.json();
      assert.equal(bodyFallback.nodes.length, 1);
      assert.equal(bodyFallback.nodes[0].id, "official-default");
      assert.equal(bodyFallback.nodes[0].status, "ok");

      // Once nodes.json is published, it replaces official-default cleanly on the next cron tick
      catalogPublished = true;
      currentNow += 5 * 60 * 1000;
      const ctx2 = makeCtx();
      await worker.scheduled({}, env, ctx2);
      await ctx2.flush();

      const resMulti = await worker.fetch(
        new Request("https://ext-stats.chost.dev/v1/relay/health.json"),
        env,
      );
      const bodyMulti = await resMulti.json();
      assert.equal(bodyMulti.nodes.length, 1);
      assert.equal(bodyMulti.nodes[0].id, "hk-1");
      assert.equal(bodyMulti.nodes[0].status, "ok");
    },
  );
});
