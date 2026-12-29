import {
  ALLOWED_DOWNLOAD_SOURCES,
  buildReleaseDownloadUrl,
  clearDashboardSessionCookie,
  computeDailySponsorVisitorHash,
  createDashboardSessionCookie,
  formatCompactBadgeCount,
  isAutomatedDownloadRequest,
  isAutomatedSponsorRequest,
  isDashboardAuthenticated,
  isUnversionedCanonicalReleaseAsset,
  normalizeSponsorCountry,
  normalizeSponsorSource,
  parseDownloadPingPayload,
  parseHeartbeatPayload,
  parseReleaseDownloadPath,
  queryDashboardOverview,
  R2_RELEASES_BASE_URL,
  RELEASE_REPO_NAME,
  RELEASE_REPO_OWNER,
  readBoundedJson,
  readExtensionLikesD1,
  readExtensionStatsD1,
  readMirrorReleaseDownloadsTotalD1,
  readRoleLikesD1,
  readWorkerMetaD1,
  recordExtensionInstallD1,
  recordExtensionLikeD1,
  recordHeartbeat,
  recordReleaseDownloadD1,
  recordRoleLikeD1,
  recordSponsorClickD1,
  resolveLatestAssetFromPayload,
  resolveSponsorTarget,
  selectLatestRelease,
  SPONSOR_FALLBACK_URL,
  utcDayString,
  verifyDashboardToken,
  writeWorkerMetaD1,
} from "./telemetry.js";
import { renderDashboardHtml } from "./dashboard-html.js";
import {
  buildRelayHealthResponse,
  readRelayHealthState,
  RELAY_HEALTH_CACHE_CONTROL,
  runRelayHealthProbe,
} from "./relay-health.js";
import {
  GitHubAuthError,
  resetGitHubAuthCache,
  resolveGitHubToken,
} from "./github-auth.js";

const prefix = "count:";
const extensionLikePrefix = "ext-like:";
const roleLikePrefix = "role-like:";
const syncMetaKey = "meta:last-sync-check";
const statsSnapshotKey = "meta:stats-snapshot";
const syncMetaWriteIntervalMs = 15 * 60 * 1000;
const syncMetaRefreshIntervalMs = 10 * 60 * 1000;
const statsSnapshotRefreshIntervalMs = 15 * 60 * 1000;
const statsSnapshotHeartbeatMs = 60 * 60 * 1000;
const syncCooldownMs = 60 * 1000;
const syncCooldownCachePath = "/__internal/sync-cooldown";
const syncCooldownCacheControl = "public, max-age=60";
const mirrorProbeCachePrefix = "/__internal/mirror-asset-probe/";
const mirrorProbePositiveTtlSeconds = 15 * 60;
const mirrorProbeNegativeTtlSeconds = 5 * 60;
const mirrorProbeTimeoutMs = 1500;
const mirrorProbeMaxMemEntries = 256;
const latestReleaseCacheControl = "public, max-age=300, s-maxage=300";
const latestReleaseStaleCacheControl = "public, max-age=30, s-maxage=30";
const latestReleaseMetaKey = "last-latest-release";
const downloadsBadgeCacheControl = "public, max-age=1800, s-maxage=1800";
const downloadsBadgeStaleCacheControl = "public, max-age=120, s-maxage=120";
const downloadsBadgeMetaKey = "downloads-badge-snapshot";
const downloadsBadgeCacheSeconds = 1800;
const downloadsBadgeFallbackFloor = 156000;
const githubReleasesListBaseUrl =
  "https://api.github.com/repos/BytePioneer-AI/codex-host/releases?per_page=100";
const githubReleasesMaxPages = 10;
const npmDownloadsPackage = "@codexhost/cli";
const npmDownloadsStartDate = "2025-01-01";
const npmmirrorDownloadsStartYear = 2026;
const installScriptCacheControl = "public, max-age=300, s-maxage=300";
const releaseUpstreamTimeoutMs = 4500;
const githubLatestReleaseUrl =
  "https://api.github.com/repos/BytePioneer-AI/codex-host/releases/latest";
const githubRepoUrl = "https://api.github.com/repos/BytePioneer-AI/codex-host";
const cnbLatestManifestUrl =
  "https://cnb.cool/BytePioneer-AI/codex-host/-/releases/latest/download/release-manifest.json";
const r2LatestManifestUrl = `${R2_RELEASES_BASE_URL}/latest/release-manifest.json`;
const installScriptUpstreamUrl =
  "https://raw.githubusercontent.com/BytePioneer-AI/codex-host/main/scripts/install-macos.sh";
const graphqlEndpoint = "https://api.github.com/graphql";
const graphqlRepoBatchSize = 40;
const statsCacheControl = "public, max-age=300, s-maxage=300";
const extensionLikesCacheControl = "public, max-age=60, s-maxage=60";
const roleLikesCacheControl = "public, max-age=60, s-maxage=60";

const idPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const roleSlugPattern = /^[a-z0-9][a-z0-9-]{0,63}$/u;
const repoSlugPattern = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/u;
const githubRepoPattern =
  /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/u;
const safeAssetName = /^(?!\.\.?$)[^/\\\r\n]+\.zip$/iu;
const shaPattern = /^[a-f0-9]{40}$/u;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const registryStateQuery = `query RegistryState($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    sources: object(expression: "main:sources") {
      ... on Tree {
        entries {
          name
          type
          object {
            ... on Blob {
              text
            }
          }
        }
      }
    }
    catalog: object(expression: "main:catalog.v2.json") {
      ... on Blob {
        oid
        isTruncated
        text
      }
    }
  }
}`;

let lastSyncCheck = null;
let lastPersistedAt = 0;
let lastPersistedOk;
let lastSyncTriggeredAtMs = 0;
let lastStatsSnapshotAtMs = 0;
let inFlightSyncPromise = null;
const mirrorProbeMemCache = new Map();

class SyncCheckError extends Error {
  constructor(safeMessage) {
    super(safeMessage);
    this.name = "SyncCheckError";
    this.safeMessage = safeMessage;
  }
}

const json = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { ...cors, ...headers } });

function githubHeaders(token, accept = "application/vnd.github+json") {
  return {
    Accept: accept,
    Authorization: `Bearer ${token}`,
    "User-Agent": "codexhost-extensions-registry-worker",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

function sanitizeSyncError(error) {
  if (
    (error instanceof SyncCheckError || error instanceof GitHubAuthError) &&
    typeof error.safeMessage === "string"
  ) {
    return error.safeMessage;
  }
  if (error?.name === "SyntaxError") return "Invalid JSON response";
  if (error?.name === "TypeError") return "Network error";
  return "Sync check failed";
}

function parseRepoSlug(slug) {
  const match = repoSlugPattern.exec(slug);
  if (!match) throw new SyncCheckError("Invalid registry repo");
  return { owner: match[1], name: match[2] };
}

async function fetchGitHubGraphQL(query, variables, token) {
  const response = await fetch(graphqlEndpoint, {
    method: "POST",
    headers: {
      ...githubHeaders(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) {
    throw new SyncCheckError(`GitHub GraphQL HTTP ${response.status}`);
  }
  const payload = await response.json();
  if (!payload || typeof payload !== "object" || !payload.data || typeof payload.data !== "object") {
    throw new SyncCheckError("GitHub GraphQL empty response");
  }
  return payload;
}

async function fetchGitHubRawBlob(owner, name, oid, token) {
  if (typeof oid !== "string" || !shaPattern.test(oid)) {
    throw new SyncCheckError("Invalid catalog blob OID");
  }
  const response = await fetch(
    `https://api.github.com/repos/${owner}/${name}/git/blobs/${oid}`,
    {
      headers: githubHeaders(token, "application/vnd.github.raw+json"),
    },
  );
  if (!response.ok) {
    throw new SyncCheckError(`GitHub blob HTTP ${response.status}`);
  }
  return response.text();
}

async function readRegistryState(registryRepo, token) {
  const { owner, name } = parseRepoSlug(registryRepo);
  const { data } = await fetchGitHubGraphQL(registryStateQuery, { owner, name }, token);
  const repoData = data.repository;
  if (!repoData) throw new SyncCheckError("Registry repository unavailable");

  const treeEntries = repoData.sources?.entries;
  if (!Array.isArray(treeEntries)) {
    throw new SyncCheckError("Invalid sources directory");
  }

  const sources = [];
  for (const entry of treeEntries) {
    if (typeof entry?.name !== "string" || !entry.name.endsWith(".json")) continue;
    if ((entry.type && entry.type !== "blob") || typeof entry.object?.text !== "string") {
      throw new SyncCheckError("Invalid source file");
    }
    const source = JSON.parse(entry.object.text);
    if (typeof source?.id !== "string" || entry.name !== `${source.id}.json`) {
      throw new SyncCheckError("Source ID mismatch");
    }
    sources.push(source);
  }

  const catalogBlob = repoData.catalog;
  if (!catalogBlob || typeof catalogBlob !== "object") {
    throw new SyncCheckError("Missing catalog.v2.json");
  }
  let catalogText = catalogBlob.text;
  if (catalogBlob.isTruncated === true || typeof catalogText !== "string") {
    if (typeof catalogBlob.oid === "string" && shaPattern.test(catalogBlob.oid)) {
      catalogText = await fetchGitHubRawBlob(owner, name, catalogBlob.oid, token);
    } else {
      throw new SyncCheckError("Missing catalog.v2.json");
    }
  }
  const catalogDoc = JSON.parse(catalogText);
  return { sources, catalogDoc };
}

function buildSourceReposBatchQuery(repos) {
  const varDefs = [];
  const fields = [];
  const variables = {};
  for (let i = 0; i < repos.length; i += 1) {
    const { owner, repo } = repos[i];
    varDefs.push(`$o${i}: String!`, `$n${i}: String!`);
    variables[`o${i}`] = owner;
    variables[`n${i}`] = repo;
    fields.push(`r${i}: repository(owner: $o${i}, name: $n${i}) {
    latestRelease {
      isDraft
      isPrerelease
      publishedAt
      releaseAssets(first: 50) {
        nodes {
          name
          downloadUrl
        }
      }
    }
    defaultBranchRef {
      target {
        oid
      }
    }
  }`);
  }
  const query = `query SourceRepos(${varDefs.join(", ")}) {\n  ${fields.join("\n  ")}\n}`;
  return { query, variables };
}

function resolveExpectedDownloadUrlFromRepo(source, owner, repo, repoData) {
  if (!repoData) return undefined;

  const release = repoData.latestRelease;
  const assetNodes = release?.releaseAssets?.nodes;
  if (
    release &&
    !release.isDraft &&
    !release.isPrerelease &&
    release.publishedAt &&
    Array.isArray(assetNodes)
  ) {
    const zipAssets = assetNodes.filter(
      (asset) =>
        asset &&
        typeof asset.name === "string" &&
        safeAssetName.test(asset.name) &&
        (!source.asset || asset.name === source.asset),
    );
    if (zipAssets.length > 1) return undefined;
    if (zipAssets.length === 1 && typeof zipAssets[0].downloadUrl === "string") {
      return zipAssets[0].downloadUrl;
    }
  }
  if (source.asset) return undefined;

  const sha = repoData.defaultBranchRef?.target?.oid;
  return typeof sha === "string" && shaPattern.test(sha)
    ? `https://api.github.com/repos/${owner}/${repo}/zipball/${sha}`
    : undefined;
}

async function dispatchWorkflow(registryRepo, workflow, token) {
  const response = await fetch(
    `https://api.github.com/repos/${registryRepo}/actions/workflows/${workflow}/dispatches`,
    {
      method: "POST",
      headers: {
        ...githubHeaders(token),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ref: "main" }),
    },
  );
  if (!response.ok) {
    throw new SyncCheckError(`Dispatch HTTP ${response.status}`);
  }
}

async function readStoredSyncCheck(env) {
  if (env?.STATS_DB) {
    const stored = await readWorkerMetaD1(env.STATS_DB, "last-sync-check");
    if (stored) return stored;
  }
  const kv = env?.STATS_KV;
  if (!kv) return null;
  try {
    const raw = await kv.get(syncMetaKey);
    if (typeof raw !== "string") return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function recordSyncCheck(env, summary, nowMs) {
  lastSyncCheck = summary;
  lastSyncTriggeredAtMs = Math.max(lastSyncTriggeredAtMs, nowMs);
  const db = env?.STATS_DB;
  const kv = env?.STATS_KV;
  if (!db && !kv) return;

  if (lastPersistedAt === 0) {
    const stored = await readStoredSyncCheck(env);
    if (stored) {
      if (typeof stored.ok === "boolean") lastPersistedOk = stored.ok;
      const storedTime = Date.parse(stored.checkedAt);
      if (Number.isFinite(storedTime)) lastPersistedAt = storedTime;
    }
  }

  const stateChanged = lastPersistedOk !== summary.ok;
  const stale = !lastPersistedAt || nowMs - lastPersistedAt >= syncMetaWriteIntervalMs;
  if (!summary.dispatched && !stateChanged && !stale) return;

  if (db) {
    await writeWorkerMetaD1(db, "last-sync-check", summary, nowMs);
    lastPersistedAt = nowMs;
    lastPersistedOk = summary.ok;
    return;
  }

  try {
    await kv.put(syncMetaKey, JSON.stringify(summary));
    lastPersistedAt = nowMs;
    lastPersistedOk = summary.ok;
  } catch {
    // Ignore KV write failures so sync detection is unaffected.
  }
}

async function getLastSyncCheck(env) {
  const memTime = lastSyncCheck?.checkedAt ? Date.parse(lastSyncCheck.checkedAt) : Number.NaN;
  const memFresh =
    lastSyncCheck && Number.isFinite(memTime) && Date.now() - memTime < syncMetaRefreshIntervalMs;
  if (memFresh) return lastSyncCheck;

  const stored = await readStoredSyncCheck(env);
  if (stored) {
    const storedTime = Date.parse(stored.checkedAt);
    if (!lastSyncCheck || !Number.isFinite(memTime) || (Number.isFinite(storedTime) && storedTime >= memTime)) {
      lastSyncCheck = stored;
      if (typeof stored.ok === "boolean") lastPersistedOk = stored.ok;
      if (Number.isFinite(storedTime)) lastPersistedAt = storedTime;
    }
  }
  return lastSyncCheck;
}

export function resetSyncState() {
  lastSyncCheck = null;
  lastPersistedAt = 0;
  lastPersistedOk = undefined;
  lastSyncTriggeredAtMs = 0;
  lastStatsSnapshotAtMs = 0;
  inFlightSyncPromise = null;
  mirrorProbeMemCache.clear();
  resetGitHubAuthCache();
}

export function checkAndDispatchSync(env = {}) {
  if (inFlightSyncPromise) return inFlightSyncPromise;
  const run = runSyncCheck(env).finally(() => {
    if (inFlightSyncPromise === run) inFlightSyncPromise = null;
  });
  inFlightSyncPromise = run;
  return run;
}

async function runSyncCheck(env = {}) {
  const nowMs = Date.now();
  const checkedAt = new Date(nowMs).toISOString();
  const registryRepo = env.REGISTRY_REPO || "BytePioneer-AI/codexhost-extensions-registry";
  const workflow = env.REGISTRY_WORKFLOW || "registry-sync.yml";

  let sourceCount = 0;
  let needsSync = false;
  let dispatched = false;

  try {
    const token = await resolveGitHubToken(env, { nowMs });
    const { sources, catalogDoc } = await readRegistryState(registryRepo, token);
    sourceCount = sources.length;

    const entries = Array.isArray(catalogDoc?.extensions) ? catalogDoc.extensions : [];
    const currentUrls = new Map(entries.map((entry) => [entry.id, entry.downloadUrl]));
    const sourceIds = new Set(sources.map((source) => source.id));

    needsSync = entries.some((entry) => !sourceIds.has(entry.id));

    if (!needsSync) {
      const uniqueRepos = [];
      const repoGroups = new Map();

      for (const source of sources) {
        const match = githubRepoPattern.exec(source.repository ?? "");
        if (!match) continue;
        const [, owner, repo] = match;
        const key = `${owner.toLowerCase()}/${repo.toLowerCase()}`;
        let group = repoGroups.get(key);
        if (!group) {
          group = { owner, repo, sources: [] };
          repoGroups.set(key, group);
          uniqueRepos.push(group);
        }
        group.sources.push(source);
      }

      for (let offset = 0; offset < uniqueRepos.length && !needsSync; offset += graphqlRepoBatchSize) {
        const batch = uniqueRepos.slice(offset, offset + graphqlRepoBatchSize);
        const { query, variables } = buildSourceReposBatchQuery(batch);
        // Partial GraphQL errors leave unavailable aliases as null while returning healthy repos.
        const { data } = await fetchGitHubGraphQL(query, variables, token);

        for (let i = 0; i < batch.length; i += 1) {
          const group = batch[i];
          const repoData = data[`r${i}`];
          if (!repoData) continue;
          for (const source of group.sources) {
            const expectedUrl = resolveExpectedDownloadUrlFromRepo(
              source,
              group.owner,
              group.repo,
              repoData,
            );
            if (expectedUrl && currentUrls.get(source.id) !== expectedUrl) {
              needsSync = true;
              break;
            }
          }
          if (needsSync) break;
        }
      }
    }

    if (needsSync) {
      await dispatchWorkflow(registryRepo, workflow, token);
      dispatched = true;
    }

    const summary = {
      checkedAt,
      ok: true,
      needsSync,
      dispatched,
      sourceCount,
      error: null,
    };
    await recordSyncCheck(env, summary, nowMs);
    return summary;
  } catch (error) {
    const summary = {
      checkedAt,
      ok: false,
      needsSync,
      dispatched,
      sourceCount,
      error: sanitizeSyncError(error),
    };
    await recordSyncCheck(env, summary, nowMs);
    return summary;
  }
}

function readCount(value) {
  if (typeof value !== "string" || !/^\d+$/u.test(value)) return undefined;
  const count = Number(value);
  return Number.isSafeInteger(count) ? count : undefined;
}

async function snapshotStats(kv) {
  const downloads = Object.create(null);
  const likes = Object.create(null);
  let cursor;
  while (true) {
    const page = await kv.list({ cursor });
    const keys = page.keys
      .map(({ name }) => name)
      .filter(
        (key) =>
          (key.startsWith(prefix) && idPattern.test(key.slice(prefix.length))) ||
          (key.startsWith(extensionLikePrefix) &&
            idPattern.test(key.slice(extensionLikePrefix.length))),
      );
    // KV bulk reads accept at most 100 keys per call.
    for (let offset = 0; offset < keys.length; offset += 100) {
      const values = await kv.get(keys.slice(offset, offset + 100));
      for (const [key, value] of values) {
        const count = readCount(value);
        if (count === undefined) continue;
        if (key.startsWith(prefix)) {
          downloads[key.slice(prefix.length)] = count;
        } else if (key.startsWith(extensionLikePrefix)) {
          likes[key.slice(extensionLikePrefix.length)] = count;
        }
      }
    }
    if (page.list_complete) return { downloads, likes };
    cursor = page.cursor;
  }
}

async function snapshotExtensionLikes(kv) {
  const likes = Object.create(null);
  let cursor;
  while (true) {
    const page = await kv.list({ prefix: extensionLikePrefix, cursor });
    const keys = page.keys
      .map(({ name }) => name)
      .filter((key) => idPattern.test(key.slice(extensionLikePrefix.length)));
    // KV bulk reads accept at most 100 keys per call.
    for (let offset = 0; offset < keys.length; offset += 100) {
      const values = await kv.get(keys.slice(offset, offset + 100));
      for (const [key, value] of values) {
        const count = readCount(value);
        if (count !== undefined) likes[key.slice(extensionLikePrefix.length)] = count;
      }
    }
    if (page.list_complete) return likes;
    cursor = page.cursor;
  }
}

async function snapshotRoleLikes(kv) {
  const likes = Object.create(null);
  let cursor;
  while (true) {
    const page = await kv.list({ prefix: roleLikePrefix, cursor });
    const keys = page.keys
      .map(({ name }) => name)
      .filter((key) => roleSlugPattern.test(key.slice(roleLikePrefix.length)));
    // KV bulk reads accept at most 100 keys per call.
    for (let offset = 0; offset < keys.length; offset += 100) {
      const values = await kv.get(keys.slice(offset, offset + 100));
      for (const [key, value] of values) {
        const count = readCount(value);
        if (count !== undefined) likes[key.slice(roleLikePrefix.length)] = count;
      }
    }
    if (page.list_complete) return likes;
    cursor = page.cursor;
  }
}

function normalizeDownloadsMap(raw, { positiveOnly = false } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const downloads = Object.create(null);
  for (const [id, count] of Object.entries(raw)) {
    if (
      idPattern.test(id) &&
      typeof count === "number" &&
      Number.isSafeInteger(count) &&
      (positiveOnly ? count > 0 : count >= 0)
    ) {
      downloads[id] = count;
    }
  }
  return downloads;
}

function downloadsEqual(a, b) {
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

async function readStoredStatsSnapshot(kv) {
  if (!kv) return null;
  const raw = await kv.get(statsSnapshotKey);
  if (typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw);
    const downloads = normalizeDownloadsMap(parsed?.downloads);
    if (!downloads || typeof parsed?.generatedAt !== "string") return null;
    const downloads7d =
      normalizeDownloadsMap(parsed?.downloads7d, { positiveOnly: true }) ?? Object.create(null);
    const likes = normalizeDownloadsMap(parsed?.likes) ?? Object.create(null);
    return { generatedAt: parsed.generatedAt, downloads, downloads7d, likes };
  } catch {
    return null;
  }
}

export async function refreshStatsSnapshot(kv, { nowMs = Date.now(), force = false } = {}) {
  if (!kv) return null;
  if (!force && lastStatsSnapshotAtMs > 0 && nowMs - lastStatsSnapshotAtMs < statsSnapshotRefreshIntervalMs) {
    return null;
  }

  let existing = null;
  try {
    existing = await readStoredStatsSnapshot(kv);
  } catch {
    existing = null;
  }

  const existingTime = existing ? Date.parse(existing.generatedAt) : Number.NaN;
  if (!force && Number.isFinite(existingTime)) {
    lastStatsSnapshotAtMs = Math.max(lastStatsSnapshotAtMs, existingTime);
    if (nowMs - existingTime < statsSnapshotRefreshIntervalMs) {
      return existing;
    }
  }

  const { downloads, likes } = await snapshotStats(kv);
  const downloads7d = Object.create(null);
  const payload = { generatedAt: new Date(nowMs).toISOString(), downloads, downloads7d, likes };
  const changed =
    !existing ||
    !downloadsEqual(existing.downloads, downloads) ||
    !downloadsEqual(existing.downloads7d, downloads7d) ||
    !downloadsEqual(existing.likes, likes);
  const heartbeatDue = !Number.isFinite(existingTime) || nowMs - existingTime >= statsSnapshotHeartbeatMs;

  lastStatsSnapshotAtMs = nowMs;
  if (changed || heartbeatDue) {
    try {
      await kv.put(statsSnapshotKey, JSON.stringify(payload));
    } catch {
      // Preserve read availability even if KV write quota is temporarily exhausted.
    }
    return payload;
  }
  return existing;
}

function getDefaultCache() {
  return typeof caches !== "undefined" && caches?.default ? caches.default : undefined;
}

async function readSyncCooldownAtMs(cache, cooldownKey, nowMs) {
  let recentAtMs = lastSyncTriggeredAtMs;
  if (lastSyncCheck?.checkedAt) {
    const checkedAtMs = Date.parse(lastSyncCheck.checkedAt);
    if (Number.isFinite(checkedAtMs) && checkedAtMs > recentAtMs) {
      recentAtMs = checkedAtMs;
    }
  }
  if (recentAtMs > 0 && nowMs - recentAtMs < syncCooldownMs) {
    return recentAtMs;
  }
  if (!cache) return recentAtMs;
  try {
    const cached = await cache.match(cooldownKey);
    if (cached) {
      const payload = await cached.json().catch(() => null);
      const cachedAtMs =
        typeof payload?.checkedAtMs === "number" && Number.isFinite(payload.checkedAtMs)
          ? payload.checkedAtMs
          : nowMs;
      if (cachedAtMs > recentAtMs) recentAtMs = cachedAtMs;
    }
  } catch {
    // Fall back to in-memory cooldown when Edge Cache is unavailable.
  }
  return recentAtMs;
}

async function writeSyncCooldown(cache, cooldownKey, checkedAtMs, ctx) {
  lastSyncTriggeredAtMs = Math.max(lastSyncTriggeredAtMs, checkedAtMs);
  if (!cache) return;
  const marker = Response.json(
    { checkedAtMs },
    { status: 200, headers: { "Cache-Control": syncCooldownCacheControl } },
  );
  const putPromise = Promise.resolve(cache.put(cooldownKey, marker)).catch(() => {});
  if (ctx?.waitUntil) {
    ctx.waitUntil(putPromise);
  } else {
    await putPromise;
  }
}

function syncResultStatus(summary) {
  if (!summary.ok) return 503;
  if (summary.dispatched) return 202;
  return 200;
}

function normalizeMirrorDownloadMode(rawMode) {
  if (typeof rawMode !== "string") return "probe";
  const normalized = rawMode.trim().toLowerCase();
  if (normalized === "off" || normalized === "false" || normalized === "0") return "off";
  if (normalized === "on" || normalized === "true" || normalized === "1") return "on";
  return "probe";
}

function writeMirrorProbeMemCache(key, available, nowMs) {
  if (mirrorProbeMemCache.size >= mirrorProbeMaxMemEntries) {
    const oldestKey = mirrorProbeMemCache.keys().next().value;
    if (oldestKey !== undefined) mirrorProbeMemCache.delete(oldestKey);
  }
  const ttlMs = (available ? mirrorProbePositiveTtlSeconds : mirrorProbeNegativeTtlSeconds) * 1000;
  mirrorProbeMemCache.set(key, { available, expiresAtMs: nowMs + ttlMs });
}

async function probeMirrorAssetLive(assetUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), mirrorProbeTimeoutMs);
  try {
    const response = await fetch(assetUrl, {
      method: "GET",
      headers: {
        Range: "bytes=0-0",
        "User-Agent": "codexhost-download-router",
      },
      redirect: "follow",
      signal: controller.signal,
    });
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    const isErrorPage =
      contentType.includes("text/html") ||
      contentType.includes("application/json") ||
      contentType.includes("application/xml") ||
      contentType.includes("text/xml");
    const available = (response.status === 200 || response.status === 206) && !isErrorPage;
    await response.body?.cancel?.().catch(() => {});
    return available;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function isMirrorAssetAvailable(source, assetUrl, tag, asset, origin, ctx) {
  const nowMs = Date.now();
  const memKey = `${source}/${tag}/${asset}`;
  const memHit = mirrorProbeMemCache.get(memKey);
  if (memHit && memHit.expiresAtMs > nowMs) {
    return memHit.available;
  }

  const cache = getDefaultCache();
  const cacheKey = new Request(
    `${origin}${mirrorProbeCachePrefix}${encodeURIComponent(source)}/${encodeURIComponent(tag)}/${encodeURIComponent(asset)}`,
    { method: "GET" },
  );
  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const payload = await cached.json().catch(() => null);
        if (typeof payload?.available === "boolean") {
          writeMirrorProbeMemCache(memKey, payload.available, nowMs);
          return payload.available;
        }
      }
    } catch {
      // Fall through to live probe if Edge Cache is unavailable.
    }
  }

  const available = await probeMirrorAssetLive(assetUrl);
  writeMirrorProbeMemCache(memKey, available, nowMs);

  if (cache) {
    const ttlSeconds = available ? mirrorProbePositiveTtlSeconds : mirrorProbeNegativeTtlSeconds;
    const marker = Response.json(
      { available },
      { status: 200, headers: { "Cache-Control": `public, max-age=${ttlSeconds}` } },
    );
    const putPromise = Promise.resolve(cache.put(cacheKey, marker)).catch(() => {});
    if (ctx?.waitUntil) {
      ctx.waitUntil(putPromise);
    } else {
      await putPromise;
    }
  }
  return available;
}

async function shouldRouteToMirror(source, mode, parsedPath, origin, ctx) {
  if (mode === "off") return false;
  // R2 only publishes versioned /releases/<tag>/<asset> objects, not /releases/latest/<asset>.
  if (source === "r2" && parsedPath.tag === "latest") return false;
  if (mode === "on") return true;
  const mirrorUrl = buildReleaseDownloadUrl(source, parsedPath.tag, parsedPath.asset);
  return isMirrorAssetAvailable(source, mirrorUrl, parsedPath.tag, parsedPath.asset, origin, ctx);
}

async function fetchWithTimeout(targetUrl, init = {}, timeoutMs = releaseUpstreamTimeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(targetUrl, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGitHubPublicJson(targetUrl, token) {
  const baseHeaders = {
    Accept: "application/vnd.github+json",
    "User-Agent": "codexhost-extensions-registry-worker",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const trimmedToken = typeof token === "string" ? token.trim() : "";
  try {
    let response = await fetchWithTimeout(
      targetUrl,
      {
        headers: trimmedToken
          ? { ...baseHeaders, Authorization: `Bearer ${trimmedToken}` }
          : baseHeaders,
      },
      releaseUpstreamTimeoutMs,
    );
    if (trimmedToken && (response.status === 401 || response.status === 403)) {
      await response.body?.cancel?.().catch(() => {});
      response = await fetchWithTimeout(targetUrl, { headers: baseHeaders }, releaseUpstreamTimeoutMs);
    }
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {});
      return null;
    }
    return await response.json();
  } catch {
    return null;
  }
}

async function fetchMirrorManifestJson(manifestUrl) {
  try {
    const response = await fetchWithTimeout(
      manifestUrl,
      {
        headers: {
          Accept: "application/json",
          "User-Agent": "codexhost-extensions-registry-worker",
        },
        redirect: "follow",
      },
      releaseUpstreamTimeoutMs,
    );
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {});
      return null;
    }
    return await response.json();
  } catch {
    return null;
  }
}

async function resolveLatestReleasePayload(origin, env = {}, ctx) {
  const cache = getDefaultCache();
  const cacheKey = new Request(`${origin}/release/latest.json`, { method: "GET" });
  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const cachedPayload = await cached.clone().json().catch(() => null);
        if (cachedPayload && typeof cachedPayload === "object") {
          return { payload: cachedPayload, cachedResponse: cached, stale: false };
        }
      }
    } catch {
      // Fall through to upstream fetch if Edge Cache is unavailable.
    }
  }

  const token = env.GITHUB_TOKEN?.trim();
  const [githubRelease, cnbManifest, r2Manifest, repoInfo] = await Promise.all([
    fetchGitHubPublicJson(githubLatestReleaseUrl, token),
    fetchMirrorManifestJson(cnbLatestManifestUrl),
    fetchMirrorManifestJson(r2LatestManifestUrl),
    fetchGitHubPublicJson(githubRepoUrl, token),
  ]);
  const starsCount =
    typeof repoInfo?.stargazers_count === "number" &&
    Number.isSafeInteger(repoInfo.stargazers_count) &&
    repoInfo.stargazers_count > 0
      ? repoInfo.stargazers_count
      : undefined;

  const payload = selectLatestRelease({ githubRelease, cnbManifest, r2Manifest, starsCount });
  if (payload) {
    const response = json(payload, 200, {
      "Cache-Control": latestReleaseCacheControl,
    });
    if (cache) {
      const putPromise = Promise.resolve(cache.put(cacheKey, response.clone())).catch(() => {});
      if (ctx?.waitUntil) {
        ctx.waitUntil(putPromise);
      } else {
        await putPromise;
      }
    }
    if (env.STATS_DB) {
      const persistPromise = writeWorkerMetaD1(env.STATS_DB, latestReleaseMetaKey, payload);
      if (ctx?.waitUntil) {
        ctx.waitUntil(persistPromise);
      } else {
        await persistPromise;
      }
    }
    return { payload, cachedResponse: response, stale: false };
  }

  if (env.STATS_DB) {
    const stored = await readWorkerMetaD1(env.STATS_DB, latestReleaseMetaKey);
    if (stored && stored.schemaVersion === 1 && typeof stored.tagName === "string") {
      return {
        payload: stored,
        cachedResponse: json(stored, 200, { "Cache-Control": latestReleaseStaleCacheControl }),
        stale: true,
      };
    }
  }

  return { payload: null, cachedResponse: null, stale: false };
}

async function fetchGitHubTotalReleaseDownloads(token) {
  let total = 0;
  for (let page = 1; page <= githubReleasesMaxPages; page += 1) {
    const releases = await fetchGitHubPublicJson(`${githubReleasesListBaseUrl}&page=${page}`, token);
    if (!Array.isArray(releases)) {
      return null;
    }
    for (const release of releases) {
      if (!Array.isArray(release?.assets)) continue;
      for (const asset of release.assets) {
        const count = Number(asset?.download_count);
        if (Number.isFinite(count) && count > 0) {
          total += Math.floor(count);
        }
      }
    }
    if (releases.length < 100) break;
  }
  return total;
}

async function fetchNpmLifetimeDownloads(nowMs = Date.now()) {
  const endDate = utcDayString(nowMs);
  const endpoint = `https://api.npmjs.org/downloads/point/${npmDownloadsStartDate}:${endDate}/${npmDownloadsPackage}`;
  try {
    const response = await fetchWithTimeout(
      endpoint,
      {
        headers: {
          Accept: "application/json",
          "User-Agent": "codexhost-extensions-registry-worker",
        },
        redirect: "follow",
      },
      releaseUpstreamTimeoutMs,
    );
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {});
      return null;
    }
    const payload = await response.json();
    const downloads = Number(payload?.downloads);
    return Number.isFinite(downloads) && downloads >= 0 ? Math.floor(downloads) : null;
  } catch {
    return null;
  }
}

async function fetchNpmmirrorLifetimeDownloads(nowMs = Date.now()) {
  const endDate = utcDayString(nowMs);
  const endYear = Number(endDate.slice(0, 4));
  if (!Number.isFinite(endYear) || endYear < npmmirrorDownloadsStartYear) {
    return 0;
  }

  // npmmirror caps a single /downloads/range query to 1 year, so aggregate by calendar year.
  const ranges = [];
  for (let year = npmmirrorDownloadsStartYear; year <= endYear; year += 1) {
    const start = `${year}-01-01`;
    const end = year === endYear ? endDate : `${year}-12-31`;
    ranges.push({ start, end });
  }

  try {
    const totals = await Promise.all(
      ranges.map(async ({ start, end }) => {
        const endpoint = `https://registry.npmmirror.com/downloads/range/${start}:${end}/${npmDownloadsPackage}`;
        const response = await fetchWithTimeout(
          endpoint,
          {
            headers: {
              Accept: "application/json",
              "User-Agent": "codexhost-extensions-registry-worker",
            },
            redirect: "follow",
          },
          releaseUpstreamTimeoutMs,
        );
        if (!response.ok) {
          await response.body?.cancel?.().catch(() => {});
          return null;
        }
        const payload = await response.json();
        if (!Array.isArray(payload?.downloads)) {
          return null;
        }
        let yearTotal = 0;
        for (const entry of payload.downloads) {
          const count = Number(entry?.downloads);
          if (Number.isFinite(count) && count > 0) {
            yearTotal += Math.floor(count);
          }
        }
        return yearTotal;
      }),
    );

    if (totals.some((value) => value === null)) {
      return null;
    }
    return totals.reduce((sum, value) => sum + value, 0);
  } catch {
    return null;
  }
}

async function resolveDownloadsBadgeResponse(origin, env = {}, ctx) {
  const cache = getDefaultCache();
  const cacheKey = new Request(`${origin}/badges/downloads.json`, { method: "GET" });
  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    } catch {
      // Fall through to live aggregation if Edge Cache is unavailable.
    }
  }

  const token = env.GITHUB_TOKEN?.trim();
  const db = env.STATS_DB ?? null;
  const [githubLive, npmLive, npmmirrorLive, mirrorLive, stored] = await Promise.all([
    fetchGitHubTotalReleaseDownloads(token),
    fetchNpmLifetimeDownloads(),
    fetchNpmmirrorLifetimeDownloads(),
    readMirrorReleaseDownloadsTotalD1(db),
    db ? readWorkerMetaD1(db, downloadsBadgeMetaKey) : Promise.resolve(null),
  ]);

  const prevGithub =
    typeof stored?.github === "number" && Number.isFinite(stored.github) && stored.github >= 0
      ? Math.floor(stored.github)
      : 0;
  const prevNpm =
    typeof stored?.npm === "number" && Number.isFinite(stored.npm) && stored.npm >= 0
      ? Math.floor(stored.npm)
      : 0;
  const prevNpmmirror =
    typeof stored?.npmmirror === "number" &&
    Number.isFinite(stored.npmmirror) &&
    stored.npmmirror >= 0
      ? Math.floor(stored.npmmirror)
      : 0;
  const prevMirror =
    typeof stored?.mirror === "number" && Number.isFinite(stored.mirror) && stored.mirror >= 0
      ? Math.floor(stored.mirror)
      : 0;

  const hasAnyLive =
    githubLive !== null || npmLive !== null || npmmirrorLive !== null || mirrorLive !== null;
  const hasStored = prevGithub + prevNpm + prevNpmmirror + prevMirror > 0;

  const github = githubLive !== null ? Math.max(githubLive, prevGithub) : prevGithub;
  const npm = npmLive !== null ? Math.max(npmLive, prevNpm) : prevNpm;
  const npmmirror = npmmirrorLive !== null ? Math.max(npmmirrorLive, prevNpmmirror) : prevNpmmirror;
  const mirror = mirrorLive !== null ? Math.max(mirrorLive, prevMirror) : prevMirror;
  const rawTotal = github + npm + npmmirror + mirror;
  const total = hasAnyLive || hasStored ? rawTotal : downloadsBadgeFallbackFloor;
  const isFresh = githubLive !== null && npmLive !== null && npmmirrorLive !== null;

  const badgePayload = {
    schemaVersion: 1,
    label: "downloads",
    message: formatCompactBadgeCount(total),
    color: "444c56",
    cacheSeconds: downloadsBadgeCacheSeconds,
  };

  const response = json(badgePayload, 200, {
    "Cache-Control": isFresh ? downloadsBadgeCacheControl : downloadsBadgeStaleCacheControl,
  });

  if (cache) {
    const putPromise = Promise.resolve(cache.put(cacheKey, response.clone())).catch(() => {});
    if (ctx?.waitUntil) {
      ctx.waitUntil(putPromise);
    } else {
      await putPromise;
    }
  }

  if (db && hasAnyLive) {
    const snapshot = {
      schemaVersion: 1,
      github,
      npm,
      npmmirror,
      mirror,
      total,
      updatedAt: new Date().toISOString(),
    };
    const persistPromise = writeWorkerMetaD1(db, downloadsBadgeMetaKey, snapshot);
    if (ctx?.waitUntil) {
      ctx.waitUntil(persistPromise);
    } else {
      await persistPromise;
    }
  }

  return response;
}

async function fetchInstallScriptText() {
  try {
    const response = await fetchWithTimeout(
      installScriptUpstreamUrl,
      {
        headers: {
          "User-Agent": "codexhost-extensions-registry-worker",
        },
        redirect: "follow",
      },
      releaseUpstreamTimeoutMs,
    );
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {});
      return null;
    }
    const text = await response.text();
    if (!text || !text.startsWith("#!")) return null;
    return text;
  } catch {
    return null;
  }
}

export default {
  async scheduled(_event, env, ctx) {
    const tasks = [checkAndDispatchSync(env)];
    if (!env.STATS_DB && env.STATS_KV) {
      tasks.push(refreshStatsSnapshot(env.STATS_KV));
    }
    if (env?.STATS_DB || env?.STATS_KV || env?.RELAY_NODES_URL) {
      tasks.push(
        Promise.resolve()
          .then(() => runRelayHealthProbe(env))
          .catch(() => {
            // Isolate relay health probe failures so extension sync and telemetry are never affected.
          }),
      );
    }
    ctx.waitUntil(Promise.allSettled(tasks));
  },
  async fetch(request, env = {}, ctx) {
    const db = env.STATS_DB;
    const kv = env.STATS_KV;
    const { method } = request;
    const url = new URL(request.url);
    const { pathname } = url;
    if (method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    if (method === "GET" && pathname === "/health") {
      const sync = await getLastSyncCheck(env);
      return json(db ? { ok: true, storage: "d1", sync: sync ?? null } : { ok: true, sync: sync ?? null });
    }

    if (pathname === "/v1/relay/health.json") {
      if (method !== "GET" && method !== "HEAD") {
        return json({ error: "Method not allowed" }, 405, {
          Allow: "GET, HEAD, OPTIONS",
          "Cache-Control": "no-store",
        });
      }
      const cache = getDefaultCache();
      const cacheKey = new Request(`${url.origin}/v1/relay/health.json`, { method: "GET" });
      if (cache) {
        try {
          const cached = await cache.match(cacheKey);
          if (cached) {
            return method === "HEAD"
              ? new Response(null, { status: cached.status, headers: cached.headers })
              : cached;
          }
        } catch {
          // Fall through to storage if Edge Cache is unavailable.
        }
      }

      let storedState = null;
      try {
        storedState = await readRelayHealthState(env);
      } catch {
        storedState = null;
      }
      const payload = buildRelayHealthResponse(storedState, Date.now());
      const response = json(payload, 200, {
        "Cache-Control": RELAY_HEALTH_CACHE_CONTROL,
      });
      if (cache) {
        const putPromise = Promise.resolve(cache.put(cacheKey, response.clone())).catch(() => {});
        if (ctx?.waitUntil) {
          ctx.waitUntil(putPromise);
        } else {
          await putPromise;
        }
      }
      return method === "HEAD"
        ? new Response(null, { status: response.status, headers: response.headers })
        : response;
    }

    if (pathname === "/go" || pathname.startsWith("/go/")) {
      if (method !== "GET" && method !== "HEAD") {
        return json({ error: "Method not allowed" }, 405, {
          Allow: "GET, HEAD, OPTIONS",
          "Cache-Control": "no-store",
        });
      }
      let rawSlug = "";
      if (pathname.startsWith("/go/")) {
        try {
          rawSlug = decodeURIComponent(pathname.slice("/go/".length));
        } catch {
          rawSlug = "";
        }
      }
      const target = resolveSponsorTarget(rawSlug);
      const location = target ? target.url : SPONSOR_FALLBACK_URL;

      if (target && db && !isAutomatedSponsorRequest(request)) {
        const nowMs = Date.now();
        const day = utcDayString(nowMs);
        const source = normalizeSponsorSource(url.searchParams.get("src"));
        const country = normalizeSponsorCountry(request.cf?.country);
        const salt = env.SPONSOR_HASH_SALT || env.DASHBOARD_TOKEN || "";
        const trackPromise = computeDailySponsorVisitorHash(request, day, target.slug, salt)
          .then((visitorHash) =>
            recordSponsorClickD1(db, {
              slug: target.slug,
              source,
              country,
              visitorHash,
              nowMs,
            }),
          )
          .catch(() => {
            // Never let analytics write failures affect the 302 redirect.
          });
        if (ctx?.waitUntil) {
          ctx.waitUntil(trackPromise);
        }
      }

      return new Response(null, {
        status: 302,
        headers: {
          Location: location,
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          "X-Robots-Tag": "noindex, nofollow",
        },
      });
    }

    if (pathname === "/dl" || pathname.startsWith("/dl/")) {
      if (method !== "GET" && method !== "HEAD") {
        return json({ error: "Method not allowed" }, 405, {
          Allow: "GET, HEAD, OPTIONS",
          "Cache-Control": "no-store",
        });
      }
      const parsedPath = parseReleaseDownloadPath(pathname);
      if (!parsedPath.ok) {
        return json({ error: parsedPath.error }, 400, { "Cache-Control": "no-store" });
      }
      const rawSource = (url.searchParams.get("source") ?? "").trim().toLowerCase();
      if (rawSource && rawSource !== "auto" && !ALLOWED_DOWNLOAD_SOURCES.has(rawSource)) {
        return json({ error: "Invalid source parameter" }, 400, { "Cache-Control": "no-store" });
      }
      const requestedSource = rawSource || "auto";
      const country = normalizeSponsorCountry(request.cf?.country);

      let effectivePath = parsedPath;
      if (parsedPath.tag === "latest" && isUnversionedCanonicalReleaseAsset(parsedPath.asset)) {
        const latestResult = await resolveLatestReleasePayload(url.origin, env, ctx);
        const resolved = resolveLatestAssetFromPayload(latestResult.payload, parsedPath.asset);
        if (resolved) {
          effectivePath = {
            ...parsedPath,
            tag: resolved.tag,
            version: resolved.version,
            asset: resolved.asset,
          };
        } else {
          // Unversioned asset names do not exist on GitHub/CNB releases/latest/download;
          // redirect to the Releases latest landing page rather than serving a 404 binary link.
          return new Response(null, {
            status: 302,
            headers: {
              Location: `https://github.com/${RELEASE_REPO_OWNER}/${RELEASE_REPO_NAME}/releases/latest`,
              "Cache-Control": "no-store",
              "Referrer-Policy": "no-referrer",
              "X-Robots-Tag": "noindex, nofollow",
              Vary: "CF-IPCountry",
              "X-Download-Source": "github",
            },
          });
        }
      }

      let effectiveSource = "github";
      if (requestedSource === "cnb") {
        effectiveSource = "cnb";
      } else if (requestedSource === "r2") {
        // R2 only hosts versioned /releases/<tag>/<asset>; fall back cleanly to GitHub for `latest`.
        if (effectivePath.tag !== "latest") {
          effectiveSource = "r2";
        }
      } else if (requestedSource === "auto") {
        const cnbMode = normalizeMirrorDownloadMode(env.CNB_DOWNLOAD_MODE);
        const r2Mode = normalizeMirrorDownloadMode(env.R2_DOWNLOAD_MODE);
        if (country === "CN") {
          if (await shouldRouteToMirror("cnb", cnbMode, effectivePath, url.origin, ctx)) {
            effectiveSource = "cnb";
          } else if (await shouldRouteToMirror("r2", r2Mode, effectivePath, url.origin, ctx)) {
            effectiveSource = "r2";
          }
        } else if (await shouldRouteToMirror("r2", r2Mode, effectivePath, url.origin, ctx)) {
          effectiveSource = "r2";
        }
      }

      const location = buildReleaseDownloadUrl(effectiveSource, effectivePath.tag, effectivePath.asset);
      if (db && !isAutomatedDownloadRequest(request)) {
        const trackPromise = recordReleaseDownloadD1(db, {
          version: effectivePath.version,
          asset: effectivePath.asset,
          platform: effectivePath.platform,
          source: effectiveSource,
          channel: "web",
          country: country ?? "",
        }).catch(() => {
          // Never let analytics write failures affect the 302 redirect.
        });
        if (ctx?.waitUntil) {
          ctx.waitUntil(trackPromise);
        }
      }

      return new Response(null, {
        status: 302,
        headers: {
          Location: location,
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          "X-Robots-Tag": "noindex, nofollow",
          Vary: "CF-IPCountry",
          "X-Download-Source": effectiveSource,
        },
      });
    }

    if (pathname === "/badges/downloads.json") {
      if (method !== "GET" && method !== "HEAD") {
        return json({ error: "Method not allowed" }, 405, {
          Allow: "GET, HEAD, OPTIONS",
          "Cache-Control": "no-store",
        });
      }
      const badgeResponse = await resolveDownloadsBadgeResponse(url.origin, env, ctx);
      return method === "HEAD"
        ? new Response(null, { status: badgeResponse.status, headers: badgeResponse.headers })
        : badgeResponse;
    }

    if (pathname === "/release/latest.json") {
      if (method !== "GET" && method !== "HEAD") {
        return json({ error: "Method not allowed" }, 405, {
          Allow: "GET, HEAD, OPTIONS",
          "Cache-Control": "no-store",
        });
      }
      const { cachedResponse } = await resolveLatestReleasePayload(url.origin, env, ctx);
      if (!cachedResponse) {
        return json({ error: "Latest release metadata unavailable" }, 503, {
          "Cache-Control": "no-store",
        });
      }
      return method === "HEAD"
        ? new Response(null, { status: cachedResponse.status, headers: cachedResponse.headers })
        : cachedResponse;
    }

    if (pathname === "/install.sh") {
      if (method !== "GET" && method !== "HEAD") {
        return json({ error: "Method not allowed" }, 405, {
          Allow: "GET, HEAD, OPTIONS",
          "Cache-Control": "no-store",
        });
      }
      const cache = getDefaultCache();
      const cacheKey = new Request(`${url.origin}/install.sh`, { method: "GET" });
      if (cache) {
        try {
          const cached = await cache.match(cacheKey);
          if (cached) {
            return method === "HEAD"
              ? new Response(null, { status: cached.status, headers: cached.headers })
              : cached;
          }
        } catch {
          // Fall through to upstream fetch if Edge Cache is unavailable.
        }
      }

      const scriptText = await fetchInstallScriptText();
      if (!scriptText) {
        return json({ error: "Install script unavailable" }, 503, {
          "Cache-Control": "no-store",
        });
      }

      const response = new Response(scriptText, {
        status: 200,
        headers: {
          ...cors,
          "Content-Type": "text/x-shellscript; charset=utf-8",
          "Cache-Control": installScriptCacheControl,
          "X-Content-Type-Options": "nosniff",
        },
      });
      if (cache) {
        const putPromise = Promise.resolve(cache.put(cacheKey, response.clone())).catch(() => {});
        if (ctx?.waitUntil) {
          ctx.waitUntil(putPromise);
        } else {
          await putPromise;
        }
      }
      return method === "HEAD"
        ? new Response(null, { status: response.status, headers: response.headers })
        : response;
    }

    if (pathname === "/v1/downloads/ping") {
      if (method !== "POST") {
        return json({ error: "Method not allowed" }, 405, {
          Allow: "POST, OPTIONS",
          "Cache-Control": "no-store",
        });
      }
      if (!db) return json({ error: "Download stats unavailable" }, 503);
      const parsedBody = await readBoundedJson(request, 2048);
      if (!parsedBody.ok) return json({ error: parsedBody.error }, parsedBody.status);
      const validated = parseDownloadPingPayload(parsedBody.body, request.cf?.country);
      if (!validated.ok) return json({ error: validated.error }, 400);
      try {
        await recordReleaseDownloadD1(db, validated.data);
        return new Response(null, {
          status: 204,
          headers: { ...cors, "Cache-Control": "no-store" },
        });
      } catch {
        return json({ error: "Download stats storage error" }, 503);
      }
    }

    if (method === "POST" && pathname === "/v1/telemetry/heartbeat") {
      if (!db) return json({ error: "Telemetry unavailable" }, 503);
      const parsedBody = await readBoundedJson(request);
      if (!parsedBody.ok) return json({ error: parsedBody.error }, parsedBody.status);
      const validated = parseHeartbeatPayload(parsedBody.body, request.cf?.country);
      if (!validated.ok) return json({ error: validated.error }, 400);
      try {
        const result = await recordHeartbeat(db, validated.data);
        return json(result, 200, { "Cache-Control": "no-store" });
      } catch {
        return json({ error: "Telemetry storage error" }, 503);
      }
    }

function resolveRelayAdminUrl(env) {
  const raw = typeof env?.RELAY_ADMIN_URL === "string" ? env.RELAY_ADMIN_URL.trim() : "";
  if (!raw || !/^https:\/\/[^\s"'<>]+$/i.test(raw)) return "";
  return raw;
}

    if (pathname === "/dashboard" || pathname === "/dashboard/") {
      if (method !== "GET") return json({ error: "Method not allowed" }, 405);
      const configured = Boolean(env.DASHBOARD_TOKEN?.trim());
      const authenticated = configured
        ? await isDashboardAuthenticated(request, env.DASHBOARD_TOKEN)
        : false;
      const relayAdminUrl = authenticated ? resolveRelayAdminUrl(env) : "";
      return new Response(renderDashboardHtml({ authenticated, configured, relayAdminUrl }), {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Robots-Tag": "noindex, nofollow",
          "Content-Security-Policy":
            "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
        },
      });
    }

    if (method === "POST" && pathname === "/v1/dashboard/auth") {
      const secret = env.DASHBOARD_TOKEN?.trim();
      if (!secret) return json({ error: "Dashboard not configured" }, 503);
      const parsedBody = await readBoundedJson(request, 2048);
      if (!parsedBody.ok) return json({ error: parsedBody.error }, parsedBody.status);
      if (!verifyDashboardToken(parsedBody.body?.token, secret)) {
        return json({ error: "Unauthorized" }, 401, { "Cache-Control": "no-store" });
      }
      const cookie = await createDashboardSessionCookie(secret, url.protocol === "https:");
      return json({ ok: true, relayAdminUrl: resolveRelayAdminUrl(env) }, 200, {
        "Cache-Control": "no-store",
        "Set-Cookie": cookie,
      });
    }

    if (method === "POST" && pathname === "/v1/dashboard/logout") {
      const cookie = clearDashboardSessionCookie(url.protocol === "https:");
      return json({ ok: true }, 200, {
        "Cache-Control": "no-store",
        "Set-Cookie": cookie,
      });
    }

    if (method === "GET" && pathname === "/v1/dashboard/overview") {
      const secret = env.DASHBOARD_TOKEN?.trim();
      if (!secret) return json({ error: "Dashboard not configured" }, 503);
      if (!db) return json({ error: "D1 database not configured" }, 503);
      if (!(await isDashboardAuthenticated(request, secret))) {
        return json({ error: "Unauthorized" }, 401, { "Cache-Control": "no-store" });
      }
      const daysParam = Number(url.searchParams.get("days") ?? "30");
      try {
        const overview = await queryDashboardOverview(db, daysParam);
        return json(overview, 200, {
          "Cache-Control": "no-store",
          "X-Robots-Tag": "noindex, nofollow",
        });
      } catch {
        return json({ error: "Dashboard query failed" }, 503);
      }
    }

    if (method === "POST" && pathname === "/sync") {
      const cache = getDefaultCache();
      const cooldownKey = new Request(`${url.origin}${syncCooldownCachePath}`, { method: "GET" });

      if (inFlightSyncPromise) {
        const summary = await inFlightSyncPromise;
        return json(summary, syncResultStatus(summary));
      }

      const nowMs = Date.now();
      const recentAtMs = await readSyncCooldownAtMs(cache, cooldownKey, nowMs);
      if (!inFlightSyncPromise && recentAtMs > 0 && nowMs - recentAtMs < syncCooldownMs) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((syncCooldownMs - (nowMs - recentAtMs)) / 1000),
        );
        const sync = await getLastSyncCheck(env);
        return json(
          { ok: true, throttled: true, retryAfterSeconds, sync: sync ?? null },
          429,
          { "Retry-After": String(retryAfterSeconds) },
        );
      }

      const summary = await checkAndDispatchSync(env);
      const checkedAtMs = Date.parse(summary.checkedAt);
      await writeSyncCooldown(
        cache,
        cooldownKey,
        Number.isFinite(checkedAtMs) ? checkedAtMs : Date.now(),
        ctx,
      );
      return json(summary, syncResultStatus(summary));
    }
    try {
      if (method === "POST" && pathname.startsWith("/install/")) {
        let id;
        try {
          id = decodeURIComponent(pathname.slice("/install/".length));
        } catch {
          return json({ error: "Invalid extension ID" }, 400);
        }
        if (!idPattern.test(id)) return json({ error: "Invalid extension ID" }, 400);
        if (db) {
          const result = await recordExtensionInstallD1(db, id);
          return json(result);
        }
        const key = `${prefix}${id}`;
        // KV read-modify-write is approximate: concurrent installs can race.
        const downloads = (readCount(await kv.get(key)) ?? 0) + 1;
        if (!Number.isSafeInteger(downloads)) throw new Error("Counter overflow");
        await kv.put(key, String(downloads));
        return json({ id, downloads });
      }
      if (method === "GET" && pathname === "/stats.json") {
        const cache = getDefaultCache();
        const cacheKey = new Request(`${url.origin}/stats.json`, { method: "GET" });
        if (cache) {
          try {
            const cached = await cache.match(cacheKey);
            if (cached) return cached;
          } catch {
            // Fall through to storage if Edge Cache is unavailable.
          }
        }
        let payload;
        if (db) {
          payload = await readExtensionStatsD1(db);
        } else {
          payload = await readStoredStatsSnapshot(kv);
          if (!payload) {
            payload = await refreshStatsSnapshot(kv, { force: true });
          }
        }
        if (!payload) throw new Error("Stats unavailable");
        const response = json(payload, 200, {
          "Cache-Control": statsCacheControl,
        });
        if (cache) {
          const putPromise = Promise.resolve(cache.put(cacheKey, response.clone())).catch(() => {});
          if (ctx?.waitUntil) {
            ctx.waitUntil(putPromise);
          } else {
            await putPromise;
          }
        }
        return response;
      }
      if (method === "GET" && pathname === "/extensions/likes.json") {
        const cache = getDefaultCache();
        const cacheKey = new Request(`${url.origin}/extensions/likes.json`, { method: "GET" });
        if (cache) {
          try {
            const cached = await cache.match(cacheKey);
            if (cached) return cached;
          } catch {
            // Fall through to storage if Edge Cache is unavailable.
          }
        }
        let payload;
        if (db) {
          payload = await readExtensionLikesD1(db);
        } else if (kv) {
          payload = {
            generatedAt: new Date().toISOString(),
            likes: await snapshotExtensionLikes(kv),
          };
        } else {
          return json({ error: "Stats unavailable" }, 503);
        }
        const response = json(payload, 200, {
          "Cache-Control": extensionLikesCacheControl,
        });
        if (cache) {
          const putPromise = Promise.resolve(cache.put(cacheKey, response.clone())).catch(() => {});
          if (ctx?.waitUntil) {
            ctx.waitUntil(putPromise);
          } else {
            await putPromise;
          }
        }
        return response;
      }
      if (method === "POST" && pathname === "/extensions/like") {
        const parsedBody = await readBoundedJson(request, 1024);
        if (!parsedBody.ok) return json({ error: parsedBody.error }, parsedBody.status);
        const body = parsedBody.body;
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return json({ error: "Invalid JSON object" }, 400);
        }
        const id = body.id;
        if (typeof id !== "string" || !idPattern.test(id)) {
          return json({ error: "Invalid extension ID" }, 400);
        }
        const delta = body.delta === undefined ? 1 : body.delta;
        if (typeof delta !== "number" || !Number.isSafeInteger(delta) || delta < 1 || delta > 5) {
          return json({ error: "Invalid like delta" }, 400);
        }
        const invalidateExtensionLikesCache = () => {
          const cache = getDefaultCache();
          if (!cache || typeof cache.delete !== "function") return undefined;
          const likesKey = new Request(`${url.origin}/extensions/likes.json`, { method: "GET" });
          const statsKey = new Request(`${url.origin}/stats.json`, { method: "GET" });
          const deletePromise = Promise.all([
            Promise.resolve(cache.delete(likesKey)).catch(() => {}),
            Promise.resolve(cache.delete(statsKey)).catch(() => {}),
          ]);
          if (ctx?.waitUntil) {
            ctx.waitUntil(deletePromise);
            return undefined;
          }
          return deletePromise;
        };
        if (db) {
          const result = await recordExtensionLikeD1(db, id, delta);
          await invalidateExtensionLikesCache();
          return json(result, 200, { "Cache-Control": "no-store" });
        }
        if (kv) {
          const key = `${extensionLikePrefix}${id}`;
          // KV read-modify-write is approximate: concurrent likes can race.
          const likes = (readCount(await kv.get(key)) ?? 0) + delta;
          if (!Number.isSafeInteger(likes)) throw new Error("Counter overflow");
          await kv.put(key, String(likes));
          await invalidateExtensionLikesCache();
          return json({ ok: true, id, likes }, 200, { "Cache-Control": "no-store" });
        }
        return json({ error: "Stats unavailable" }, 503);
      }
      if (method === "GET" && pathname === "/roles/likes.json") {
        const cache = getDefaultCache();
        const cacheKey = new Request(`${url.origin}/roles/likes.json`, { method: "GET" });
        if (cache) {
          try {
            const cached = await cache.match(cacheKey);
            if (cached) return cached;
          } catch {
            // Fall through to storage if Edge Cache is unavailable.
          }
        }
        let payload;
        if (db) {
          payload = await readRoleLikesD1(db);
        } else if (kv) {
          payload = {
            generatedAt: new Date().toISOString(),
            likes: await snapshotRoleLikes(kv),
          };
        } else {
          return json({ error: "Stats unavailable" }, 503);
        }
        const response = json(payload, 200, {
          "Cache-Control": roleLikesCacheControl,
        });
        if (cache) {
          const putPromise = Promise.resolve(cache.put(cacheKey, response.clone())).catch(() => {});
          if (ctx?.waitUntil) {
            ctx.waitUntil(putPromise);
          } else {
            await putPromise;
          }
        }
        return response;
      }
      if (method === "POST" && pathname === "/roles/like") {
        const parsedBody = await readBoundedJson(request, 1024);
        if (!parsedBody.ok) return json({ error: parsedBody.error }, parsedBody.status);
        const body = parsedBody.body;
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return json({ error: "Invalid JSON object" }, 400);
        }
        const slug = body.slug;
        if (typeof slug !== "string" || !roleSlugPattern.test(slug)) {
          return json({ error: "Invalid role slug" }, 400);
        }
        const delta = body.delta === undefined ? 1 : body.delta;
        if (typeof delta !== "number" || !Number.isSafeInteger(delta) || delta < 1 || delta > 5) {
          return json({ error: "Invalid like delta" }, 400);
        }
        const invalidateRoleLikesCache = () => {
          const cache = getDefaultCache();
          if (!cache || typeof cache.delete !== "function") return undefined;
          const cacheKey = new Request(`${url.origin}/roles/likes.json`, { method: "GET" });
          const deletePromise = Promise.resolve(cache.delete(cacheKey)).catch(() => {});
          if (ctx?.waitUntil) {
            ctx.waitUntil(deletePromise);
            return undefined;
          }
          return deletePromise;
        };
        if (db) {
          const result = await recordRoleLikeD1(db, slug, delta);
          await invalidateRoleLikesCache();
          return json(result, 200, { "Cache-Control": "no-store" });
        }
        if (kv) {
          const key = `${roleLikePrefix}${slug}`;
          // KV read-modify-write is approximate: concurrent likes can race.
          const likes = (readCount(await kv.get(key)) ?? 0) + delta;
          if (!Number.isSafeInteger(likes)) throw new Error("Counter overflow");
          await kv.put(key, String(likes));
          await invalidateRoleLikesCache();
          return json({ ok: true, slug, likes }, 200, { "Cache-Control": "no-store" });
        }
        return json({ error: "Stats unavailable" }, 503);
      }
      return json({ error: "Not found" }, 404);
    } catch {
      return json({ error: "Stats unavailable" }, 503);
    }
  },
};
