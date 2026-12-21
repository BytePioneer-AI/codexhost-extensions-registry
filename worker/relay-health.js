import { readWorkerMetaD1, writeWorkerMetaD1 } from "./telemetry.js";

export const DEFAULT_RELAY_NODES_URL = "https://app.chost.dev/v2/nodes.json";
export const RELAY_HEALTH_D1_KEY = "relay-health-state";
export const RELAY_HEALTH_KV_KEY = "meta:relay-health-state";
export const RELAY_HEALTH_SCHEMA_VERSION = 1;
export const RELAY_HEALTH_BUCKET_SECONDS = 3600;
export const RELAY_HEALTH_BUCKET_COUNT = 24;
export const RELAY_HEALTH_RETENTION_HOURS = 48;
export const RELAY_HEALTH_CACHE_CONTROL = "public, max-age=60, s-maxage=60";

export const RELAY_CATALOG_TIMEOUT_MS = 5000;
export const RELAY_PROBE_TIMEOUT_MS = 5000;
export const RELAY_PROBE_DEGRADED_LATENCY_MS = 1500;
export const RELAY_PROBE_DEGRADED_LOAD = 0.85;
export const RELAY_MAX_OFFICIAL_NODES = 20;
export const RELAY_PROBE_CONCURRENCY = 6;

const MAX_RETAINED_NODES = 50;
const NODE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/u;
const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u;
const VALID_STATUSES = new Set(["ok", "degraded", "down", "unknown"]);
const DEGRADED_STATUS_VALUES = new Set([
  "degraded",
  "draining",
  "soft_full",
  "quota_draining",
  "busy",
]);
const DOWN_STATUS_VALUES = new Set(["down", "unhealthy", "error"]);

export const DEFAULT_FALLBACK_RELAY_NODE = Object.freeze({
  id: "official-default",
  url: "https://ws.chost.dev",
  region: "us-west",
  label: "US West",
});

export function utcHourIndex(nowMs = Date.now()) {
  return Math.floor(nowMs / (RELAY_HEALTH_BUCKET_SECONDS * 1000));
}

function isPrivateOrReservedIpv4(hostname) {
  const match = IPV4_PATTERN.exec(hostname);
  if (!match) return false;
  const octets = match.slice(1).map(Number);
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 192 && b === 0 && (octets[2] === 0 || octets[2] === 2)) return true; // 192.0.0.0/24, TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmark)
  if (a === 198 && b === 51 && octets[2] === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && octets[2] === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateOrReservedIpv6(rawHost) {
  const host = rawHost.replace(/^\[|\]$/gu, "").toLowerCase();
  if (!host) return true;
  // Reject all leading "::" forms (unspecified ::, loopback ::1, IPv4-mapped ::ffff:*, IPv4-compat).
  const firstGroup = host.split(":")[0];
  if (!firstGroup) return true;
  const firstVal = Number.parseInt(firstGroup, 16);
  if (!Number.isInteger(firstVal)) return true;
  if (firstVal === 0) return true; // 0000::/16 (loopback, unspecified, IPv4-mapped/compat)
  if ((firstVal & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
  if ((firstVal & 0xfe00) === 0xfc00) return true; // fc00::/7 (ULA)
  if ((firstVal & 0xff00) === 0xff00) return true; // ff00::/8 (multicast)
  return false;
}

export function isSafePublicHttpsUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;

  const rawHostname = parsed.hostname.toLowerCase();
  if (!rawHostname) return false;

  if (rawHostname.startsWith("[") || rawHostname.includes(":")) {
    return !isPrivateOrReservedIpv6(rawHostname);
  }

  const hostname = rawHostname.replace(/\.+$/u, "");
  if (!hostname) return false;
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".home.arpa")
  ) {
    return false;
  }

  if (IPV4_PATTERN.test(hostname)) {
    return !isPrivateOrReservedIpv4(hostname);
  }

  // Require at least one dot to reject bare intranet hostnames (e.g. "relay", "metadata").
  if (!hostname.includes(".")) return false;
  return true;
}

function sanitizeLabel(value, maxLen, fallback = "") {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

export function filterOfficialRelayNodes(rawNodes, maxNodes = RELAY_MAX_OFFICIAL_NODES) {
  if (!Array.isArray(rawNodes)) return [];
  const accepted = [];
  const seenIds = new Set();

  for (const entry of rawNodes) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;

    // Only accept official nodes (explicit "official" or omitted default).
    if (entry.tier !== undefined && entry.tier !== null && entry.tier !== "") {
      if (typeof entry.tier !== "string" || entry.tier.trim().toLowerCase() !== "official") {
        continue;
      }
    }

    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    if (!id || !NODE_ID_PATTERN.test(id) || seenIds.has(id)) continue;

    if (!isSafePublicHttpsUrl(entry.url)) continue;
    const origin = new URL(entry.url.trim()).origin;

    const region = sanitizeLabel(entry.region, 64, "");
    const label = sanitizeLabel(entry.label ?? entry.name, 80, id);

    seenIds.add(id);
    accepted.push({
      id,
      url: origin,
      region,
      label,
    });
    if (accepted.length >= maxNodes) break;
  }

  return accepted;
}

async function fetchWithTimeout(targetUrl, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(targetUrl, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchOfficialRelayCatalog(
  env = {},
  { timeoutMs = RELAY_CATALOG_TIMEOUT_MS } = {},
) {
  const catalogUrl =
    (typeof env?.RELAY_NODES_URL === "string" && env.RELAY_NODES_URL.trim()) ||
    DEFAULT_RELAY_NODES_URL;
  if (!isSafePublicHttpsUrl(catalogUrl)) {
    return { ok: false, nodes: [] };
  }

  try {
    const response = await fetchWithTimeout(
      catalogUrl,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": "codexhost-extensions-registry-worker",
        },
        redirect: "follow",
      },
      timeoutMs,
    );

    if (response.status === 404) {
      await response.body?.cancel?.().catch(() => {});
      return { ok: true, fallback: true, nodes: [{ ...DEFAULT_FALLBACK_RELAY_NODE }] };
    }
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {});
      return { ok: false, nodes: [] };
    }

    const payload = await response.json();
    const rawNodes = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.nodes)
        ? payload.nodes
        : null;

    if (!rawNodes || rawNodes.length === 0) {
      return { ok: true, fallback: true, nodes: [{ ...DEFAULT_FALLBACK_RELAY_NODE }] };
    }

    return {
      ok: true,
      fallback: false,
      nodes: filterOfficialRelayNodes(rawNodes),
    };
  } catch {
    return { ok: false, nodes: [] };
  }
}

export function classifyProbeResponse({
  httpStatus,
  contentType = "",
  bodyText = "",
  latencyMs = 0,
}) {
  if (typeof httpStatus !== "number" || httpStatus < 200 || httpStatus >= 300) {
    return "down";
  }

  const trimmed = typeof bodyText === "string" ? bodyText.trim() : "";
  const lowerContentType = typeof contentType === "string" ? contentType.toLowerCase() : "";
  const expectsJson = lowerContentType.includes("application/json") || trimmed.startsWith("{");

  if (expectsJson) {
    let payload;
    try {
      payload = JSON.parse(trimmed);
    } catch {
      return "down";
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return "down";
    }
    if (payload.ok === false) {
      return "down";
    }

    const rawStatus =
      typeof payload.status === "string" ? payload.status.trim().toLowerCase() : "";
    if (DOWN_STATUS_VALUES.has(rawStatus)) {
      return "down";
    }

    const highLoad =
      typeof payload.load === "number" &&
      Number.isFinite(payload.load) &&
      payload.load >= RELAY_PROBE_DEGRADED_LOAD;
    const slowLatency =
      typeof latencyMs === "number" &&
      Number.isFinite(latencyMs) &&
      latencyMs >= RELAY_PROBE_DEGRADED_LATENCY_MS;

    if (
      payload.accepting === false ||
      DEGRADED_STATUS_VALUES.has(rawStatus) ||
      highLoad ||
      slowLatency
    ) {
      return "degraded";
    }

    return "ok";
  }

  // Plain-text "ok" (or empty 200) is healthy unless slow; HTML/unexpected body is down.
  const lowerBody = trimmed.toLowerCase();
  if (lowerBody === "ok" || lowerBody === "") {
    return typeof latencyMs === "number" &&
      Number.isFinite(latencyMs) &&
      latencyMs >= RELAY_PROBE_DEGRADED_LATENCY_MS
      ? "degraded"
      : "ok";
  }
  return "down";
}

export async function probeSingleRelayNode(
  node,
  { timeoutMs = RELAY_PROBE_TIMEOUT_MS, nowMs = () => Date.now() } = {},
) {
  if (!isSafePublicHttpsUrl(node?.url)) {
    return { status: "down", latencyMs: 0 };
  }
  const healthzUrl = `${new URL(node.url).origin}/healthz`;
  const startedAt = nowMs();
  try {
    const response = await fetchWithTimeout(
      healthzUrl,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": "codexhost-extensions-registry-worker",
        },
        redirect: "manual",
      },
      timeoutMs,
    );
    const bodyText = await response.text();
    const latencyMs = Math.max(0, nowMs() - startedAt);
    const status = classifyProbeResponse({
      httpStatus: response.status,
      contentType: response.headers.get("content-type") || "",
      bodyText,
      latencyMs,
    });
    return { status, latencyMs };
  } catch {
    return { status: "down", latencyMs: Math.max(0, nowMs() - startedAt) };
  }
}

async function mapWithConcurrency(items, concurrency, workerFn) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await workerFn(items[current], current);
    }
  }

  const workers = [];
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  for (let i = 0; i < workerCount; i += 1) {
    workers.push(runWorker());
  }
  await Promise.all(workers);
  return results;
}

export function classifyHourlyBucket(bucket) {
  if (!bucket || typeof bucket !== "object") return "unknown";
  const ok = Number.isInteger(bucket.ok) && bucket.ok > 0 ? bucket.ok : 0;
  const degraded = Number.isInteger(bucket.degraded) && bucket.degraded > 0 ? bucket.degraded : 0;
  const down = Number.isInteger(bucket.down) && bucket.down > 0 ? bucket.down : 0;
  const total = ok + degraded + down;
  if (total === 0) return "unknown";
  if (down > 0 && down * 2 >= total) return "down";
  if (down > 0 || degraded > 0) return "degraded";
  return "ok";
}

function normalizeStoredBucket(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const ok = Number.isSafeInteger(raw.ok) && raw.ok > 0 ? raw.ok : 0;
  const degraded = Number.isSafeInteger(raw.degraded) && raw.degraded > 0 ? raw.degraded : 0;
  const down = Number.isSafeInteger(raw.down) && raw.down > 0 ? raw.down : 0;
  if (ok + degraded + down === 0) return null;
  return { ok, degraded, down };
}

function normalizeStoredState(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { schemaVersion: RELAY_HEALTH_SCHEMA_VERSION, activeNodeIds: [], nodes: {} };
  }
  const nodes = {};
  if (raw.nodes && typeof raw.nodes === "object" && !Array.isArray(raw.nodes)) {
    for (const [id, entry] of Object.entries(raw.nodes)) {
      if (!NODE_ID_PATTERN.test(id) || !entry || typeof entry !== "object") continue;
      const buckets = {};
      if (entry.buckets && typeof entry.buckets === "object" && !Array.isArray(entry.buckets)) {
        for (const [hourKey, rawBucket] of Object.entries(entry.buckets)) {
          if (!/^\d+$/u.test(hourKey)) continue;
          const normalized = normalizeStoredBucket(rawBucket);
          if (normalized) buckets[hourKey] = normalized;
        }
      }
      nodes[id] = {
        id,
        region: sanitizeLabel(entry.region, 64, ""),
        label: sanitizeLabel(entry.label, 80, id),
        lastStatus: VALID_STATUSES.has(entry.lastStatus) ? entry.lastStatus : "unknown",
        lastCheckedAt:
          typeof entry.lastCheckedAt === "number" && Number.isFinite(entry.lastCheckedAt)
            ? entry.lastCheckedAt
            : 0,
        buckets,
      };
    }
  }

  const activeNodeIds = [];
  const seen = new Set();
  if (Array.isArray(raw.activeNodeIds)) {
    for (const id of raw.activeNodeIds) {
      if (typeof id === "string" && Object.hasOwn(nodes, id) && !seen.has(id)) {
        seen.add(id);
        activeNodeIds.push(id);
      }
    }
  } else {
    for (const id of Object.keys(nodes)) {
      activeNodeIds.push(id);
    }
  }

  return {
    schemaVersion: RELAY_HEALTH_SCHEMA_VERSION,
    activeNodeIds,
    nodes,
  };
}

export function applyProbeResultsToState(
  prevState,
  probedEntries,
  nowMs = Date.now(),
  { retentionHours = RELAY_HEALTH_RETENTION_HOURS } = {},
) {
  const state = normalizeStoredState(prevState);
  const currentHour = utcHourIndex(nowMs);
  const minRetainedHour = currentHour - Math.max(RELAY_HEALTH_BUCKET_COUNT, retentionHours) + 1;
  const hourKey = String(currentHour);

  const activeNodeIds = [];
  const activeSet = new Set();

  for (const entry of probedEntries) {
    const id = entry?.node?.id;
    if (!id || !NODE_ID_PATTERN.test(id) || activeSet.has(id)) continue;
    activeSet.add(id);
    activeNodeIds.push(id);

    const existing = state.nodes[id] ?? {
      id,
      region: "",
      label: id,
      lastStatus: "unknown",
      lastCheckedAt: 0,
      buckets: {},
    };
    const nextBuckets = { ...existing.buckets };
    const currentBucket = nextBuckets[hourKey]
      ? { ...nextBuckets[hourKey] }
      : { ok: 0, degraded: 0, down: 0 };

    const status =
      entry.status === "ok" || entry.status === "degraded" || entry.status === "down"
        ? entry.status
        : "down";
    currentBucket[status] += 1;
    nextBuckets[hourKey] = currentBucket;

    state.nodes[id] = {
      id,
      region: sanitizeLabel(entry.node.region, 64, existing.region),
      label: sanitizeLabel(entry.node.label, 80, existing.label || id),
      lastStatus: status,
      lastCheckedAt: nowMs,
      buckets: nextBuckets,
    };
  }

  // Prune expired buckets (> retentionHours old) and drop retired empty nodes.
  const retainedNodes = {};
  const inactiveEntries = [];
  for (const [id, nodeRecord] of Object.entries(state.nodes)) {
    const prunedBuckets = {};
    for (const [key, bucket] of Object.entries(nodeRecord.buckets)) {
      const hour = Number(key);
      if (Number.isInteger(hour) && hour >= minRetainedHour && hour <= currentHour) {
        prunedBuckets[key] = bucket;
      }
    }
    const nextRecord = { ...nodeRecord, buckets: prunedBuckets };
    if (activeSet.has(id)) {
      retainedNodes[id] = nextRecord;
    } else if (Object.keys(prunedBuckets).length > 0) {
      inactiveEntries.push(nextRecord);
    }
  }

  // Cap inactive retained nodes so persisted state remains strictly bounded.
  const inactiveBudget = Math.max(0, MAX_RETAINED_NODES - Object.keys(retainedNodes).length);
  inactiveEntries
    .sort((a, b) => (b.lastCheckedAt || 0) - (a.lastCheckedAt || 0))
    .slice(0, inactiveBudget)
    .forEach((record) => {
      retainedNodes[record.id] = record;
    });

  return {
    schemaVersion: RELAY_HEALTH_SCHEMA_VERSION,
    updatedAt: new Date(nowMs).toISOString(),
    activeNodeIds,
    nodes: retainedNodes,
  };
}

export function buildRelayHealthResponse(rawState, nowMs = Date.now()) {
  const state = normalizeStoredState(rawState);
  const currentHour = utcHourIndex(nowMs);
  const oldestHour = currentHour - (RELAY_HEALTH_BUCKET_COUNT - 1);

  const nodes = [];
  for (const id of state.activeNodeIds) {
    const record = state.nodes[id];
    if (!record) continue;

    const buckets = [];
    let totalSamples = 0;
    let upSamples = 0;
    let latestBucketStatus = "unknown";

    for (let hour = oldestHour; hour <= currentHour; hour += 1) {
      const rawBucket = record.buckets[String(hour)];
      const bucketStatus = classifyHourlyBucket(rawBucket);
      buckets.push(bucketStatus);
      if (rawBucket) {
        const ok = rawBucket.ok || 0;
        const degraded = rawBucket.degraded || 0;
        const down = rawBucket.down || 0;
        totalSamples += ok + degraded + down;
        upSamples += ok + degraded;
      }
      if (bucketStatus !== "unknown") {
        latestBucketStatus = bucketStatus;
      }
    }

    const lastCheckedHour =
      record.lastCheckedAt > 0 ? utcHourIndex(record.lastCheckedAt) : Number.NEGATIVE_INFINITY;
    const status =
      totalSamples === 0
        ? "unknown"
        : lastCheckedHour >= oldestHour &&
            lastCheckedHour <= currentHour &&
            record.lastStatus !== "unknown"
          ? record.lastStatus
          : latestBucketStatus;

    const uptime24h = totalSamples > 0 ? Number((upSamples / totalSamples).toFixed(4)) : null;

    nodes.push({
      id: record.id,
      region: record.region,
      label: record.label,
      status,
      uptime24h,
      buckets,
    });
  }

  return {
    schemaVersion: RELAY_HEALTH_SCHEMA_VERSION,
    generatedAt: new Date(nowMs).toISOString(),
    bucketSeconds: RELAY_HEALTH_BUCKET_SECONDS,
    buckets: RELAY_HEALTH_BUCKET_COUNT,
    nodes,
  };
}

export async function readRelayHealthState(env = {}) {
  if (env?.STATS_DB) {
    const stored = await readWorkerMetaD1(env.STATS_DB, RELAY_HEALTH_D1_KEY);
    if (stored) return stored;
  }
  const kv = env?.STATS_KV;
  if (!kv) return null;
  try {
    const raw = await kv.get(RELAY_HEALTH_KV_KEY);
    if (typeof raw !== "string") return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function writeRelayHealthState(env = {}, state, nowMs = Date.now()) {
  if (env?.STATS_DB) {
    await writeWorkerMetaD1(env.STATS_DB, RELAY_HEALTH_D1_KEY, state, nowMs);
    return;
  }
  const kv = env?.STATS_KV;
  if (!kv) return;
  try {
    await kv.put(RELAY_HEALTH_KV_KEY, JSON.stringify(state));
  } catch {
    // Ignore transient KV write errors so scheduled probes never crash the Worker.
  }
}

export async function runRelayHealthProbe(
  env = {},
  {
    nowMs = () => Date.now(),
    catalogTimeoutMs = RELAY_CATALOG_TIMEOUT_MS,
    probeTimeoutMs = RELAY_PROBE_TIMEOUT_MS,
    concurrency = RELAY_PROBE_CONCURRENCY,
  } = {},
) {
  const catalog = await fetchOfficialRelayCatalog(env, { timeoutMs: catalogTimeoutMs });
  if (!catalog.ok) {
    return { ok: false, probedCount: 0 };
  }

  const probedEntries = await mapWithConcurrency(catalog.nodes, concurrency, async (node) => {
    const result = await probeSingleRelayNode(node, {
      timeoutMs: probeTimeoutMs,
      nowMs,
    });
    return { node, status: result.status, latencyMs: result.latencyMs };
  });

  const completedAtMs = nowMs();
  const prevState = await readRelayHealthState(env);
  const nextState = applyProbeResultsToState(prevState, probedEntries, completedAtMs);
  await writeRelayHealthState(env, nextState, completedAtMs);

  return {
    ok: true,
    fallback: Boolean(catalog.fallback),
    probedCount: probedEntries.length,
    state: nextState,
  };
}
