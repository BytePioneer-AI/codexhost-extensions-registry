/**
 * Zero-ID anonymous product telemetry, D1-backed extension stats, and authenticated dashboard queries.
 *
 * Privacy boundary & design rationale:
 * - Zero persistent identifiers: clients perform daily/weekly/monthly/retention deduplication
 *   strictly locally on disk and transmit ONLY stateless boolean increment flags and strictly
 *   allowlisted coarse dimensions (appVersion, codexDesktopVersion, os, arch, uiLanguage,
 *   surfaces, remoteAccess channel category, and official Harness IDs).
 * - Because no `installId`, UUID, hardware fingerprint, account hash, or client IP is ever
 *   accepted or stored, D1 holds ONLY aggregate counters (`daily_metrics` / `period_metrics`).
 *   Two requests cannot be correlated to the same machine or user.
 * - Server-side country aggregation uses only Cloudflare's coarse 2-letter edge country code
 *   (`request.cf.country`) counted once per `dailyActive` heartbeat; raw IP addresses are never
 *   logged or stored.
 * - Never accepts prompts, conversation content, file paths, repository names, credentials,
 *   model/provider usage, private Relay hostnames, local extensions, or custom Harness names.
 */

export const EXTENSION_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
export const ROLE_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/u;
const VERSION_PATTERN = /^[0-9A-Za-z._+-]{1,40}$/u;
const COUNTRY_PATTERN = /^[A-Z]{2}$/u;

export const ALLOWED_SURFACES = new Set([
  "codex-desktop",
  "web",
  "web-desktop-shell",
  "web-mobile",
  "ssh-remote",
  "cli",
]);

export const ALLOWED_OS = new Set(["darwin", "win32", "linux"]);
export const ALLOWED_ARCH = new Set(["arm64", "x64", "ia32", "arm"]);

export const ALLOWED_UI_LANGUAGES = new Set([
  "zh",
  "en",
  "ja",
  "ko",
  "de",
  "fr",
  "es",
  "pt",
  "ru",
  "other",
]);

export const ALLOWED_HARNESSES = new Set([
  "codex",
  "claude-code",
  "antigravity",
  "pi",
  "opencode",
  "cursor-cli",
  "deepseek-harness",
  "grok",
  "omp",
  "qwen-code",
  "kiro-cli",
  "codebuddy",
  "workbuddy",
  "devin",
  "hermes",
  "qoder",
  "qoder-cn",
  "kimi-code",
  "zcode",
  "copilot",
  "custom",
]);

export const ALLOWED_REMOTE_ACCESS_CHANNELS = new Set([
  "official-relay",
  "self-hosted-relay",
  "tailscale-serve",
  "tailscale-funnel",
  "tailscale-ip",
  "lan",
  "custom-proxy",
  "remote-peer",
]);

export const ALLOWED_STAR_PROMPT_EVENTS = new Set([
  "shown",
  "clicked",
  "starred-gh",
  "opened-browser",
  "dismissed",
]);

export const SPONSOR_LIST = Object.freeze([
  Object.freeze({
    slug: "vibeapi",
    name: "VibeAPI",
    url: "https://vibeapi.cc/sign-up?aff=AOYp",
  }),
  Object.freeze({
    slug: "mtnapi",
    name: "Mountains API",
    url: "https://mtnapi.com/r/chosde",
  }),
]);

export const SPONSOR_MAP = new Map(SPONSOR_LIST.map((item) => [item.slug, item]));
export const SPONSOR_FALLBACK_URL = "https://chost.dev";
export const ALLOWED_SPONSOR_SOURCES = new Set(["en", "zh", "ko", "web"]);

export const RELEASE_REPO_OWNER = "BytePioneer-AI";
export const RELEASE_REPO_NAME = "codex-host";
export const R2_RELEASES_BASE_URL = "https://dl.chost.dev/releases";
export const RELEASE_TAG_PATTERN = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;
export const RELEASE_ASSET_PATTERN =
  /^codexhost-[0-9A-Za-z._-]{1,100}(?:\.(?:dmg|exe|msi|apk|zip|tar\.gz|tgz|AppImage|deb|rpm|sha256)|-linux-(?:amd64|arm64))$/u;
export const UNVERSIONED_CANONICAL_ASSET_PATTERN =
  /^codexhost-(macos-(?:arm64|x64)\.dmg|windows-(?:x64|arm64)\.exe|linux-(?:x64|arm64)\.tar\.gz|android\.apk)$/u;
export const ALLOWED_DOWNLOAD_SOURCES = new Set(["github", "cnb", "r2"]);
export const ALLOWED_DOWNLOAD_CHANNELS = new Set(["web", "app"]);
export const ALLOWED_DOWNLOAD_PLATFORMS = new Set([
  "macos-arm64",
  "macos-x64",
  "windows-x64",
  "windows-arm64",
  "linux-x64",
  "linux-arm64",
  "android",
  "macos",
  "windows",
  "linux",
  "relay-linux-amd64",
  "relay-linux-arm64",
  "other",
]);
const ALLOWED_DOWNLOAD_PING_KEYS = new Set(["version", "platform", "asset", "source", "channel"]);
const FORBIDDEN_IDENTIFIER_KEYS = new Set([
  "installid",
  "deviceid",
  "userid",
  "clientid",
  "machineid",
  "fingerprint",
  "uuid",
  "ip",
  "ipaddress",
]);
const DOWNLOAD_CRAWLER_UA_PATTERN =
  /(?:googlebot|bingbot|bingpreview|slurp|duckduckbot|baiduspider|yandex|sogou|exabot|ia_archiver|bytespider|applebot|facebookexternalhit|facebot|twitterbot|slackbot|discordbot|telegrambot|whatsapp|linkedinbot|embedly|quora link preview|pinterest|skypeuripreview|vkshare|w3c_validator|redditbot|gptbot|chatgpt-user|claudebot|anthropic-ai|ccbot|petalbot|semrush|ahrefs|mj12bot|dotbot|rogerbot|screaming frog|headless|phantomjs|lighthouse|pagespeed|gtmetrix|pingdom|uptimerobot|statuscake|datadog|newrelic|github-camo|github-hookshot)/iu;

const SPONSOR_BOT_UA_PATTERN =
  /(?:bot|crawl|spider|slurp|mediapartners|bingpreview|facebookexternalhit|facebot|twitterbot|slackbot|discordbot|telegrambot|whatsapp|linkedinbot|embedly|quora link preview|pinterest|skypeuripreview|vkshare|w3c_validator|redditbot|applebot|yandex|baiduspider|duckduckbot|sogou|exabot|ia_archiver|bytespider|gptbot|chatgpt-user|claudebot|anthropic-ai|ccbot|petalbot|semrush|ahrefs|mj12bot|dotbot|rogerbot|screaming frog|headless|phantomjs|puppeteer|playwright|selenium|lighthouse|pagespeed|gtmetrix|pingdom|uptimerobot|statuscake|datadog|newrelic|github-camo|github-hookshot|curl\/|wget\/|python-requests|python-urllib|httpx|aiohttp|go-http-client|java\/|okhttp|axios\/|node-fetch|undici|libwww-perl|scrapy|postman|insomnia|httpie)/iu;

const PREFETCH_HEADER_PATTERN = /\b(?:prefetch|prerender|preview)\b/iu;

const MAX_HEARTBEAT_BYTES = 4 * 1024;
const DASHBOARD_COOKIE_HTTPS = "__Host-ch_dash_session";
const DASHBOARD_COOKIE_HTTP = "ch_dash_session";
const DASHBOARD_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

export function utcDayString(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function utcMonthString(day) {
  return day.slice(0, 7);
}

export function isoWeekString(day) {
  const date = new Date(`${day}T00:00:00Z`);
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((date - yearStart) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

export function diffUtcDays(fromDay, toDay) {
  const fromMs = Date.parse(`${fromDay}T00:00:00Z`);
  const toMs = Date.parse(`${toDay}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return Number.NaN;
  return Math.round((toMs - fromMs) / 86_400_000);
}

export function addUtcDays(day, deltaDays) {
  const ms = Date.parse(`${day}T00:00:00Z`) + deltaDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function sanitizeString(value, pattern, maxLen = 64) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  if (pattern && !pattern.test(trimmed)) return null;
  return trimmed;
}

function sanitizeAllowedList(raw, allowedSet, maxItems = 32) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const v = item.trim();
    if (!allowedSet.has(v) || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
    if (out.length >= maxItems) break;
  }
  return out.sort();
}

export function normalizeUiLanguage(raw) {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replaceAll("_", "-").split(".")[0];
  if (!cleaned) return null;
  const primary = cleaned.split("-")[0]?.toLowerCase();
  if (!primary || !/^[a-z]{2,5}$/u.test(primary)) return null;
  return ALLOWED_UI_LANGUAGES.has(primary) ? primary : "other";
}

export function parseHeartbeatPayload(body, cfCountry) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Invalid JSON object" };
  }
  // Explicitly reject client identifiers so this endpoint stays strictly zero-ID.
  if ("installId" in body || "deviceId" in body || "userId" in body) {
    return { ok: false, error: "Client identifiers are not accepted" };
  }

  const dailyActive = body.dailyActive === true;
  const weeklyActive = body.weeklyActive === true;
  const monthlyActive = body.monthlyActive === true;
  const newInstall = body.newInstall === true;
  const retainedD1 = body.retainedD1 === true;
  const retainedD7 = body.retainedD7 === true;
  const remoteAny = body.remoteAny === true;

  const appVersion = sanitizeString(body.appVersion, VERSION_PATTERN, 40);
  const codexDesktopVersion = sanitizeString(body.codexDesktopVersion, VERSION_PATTERN, 40);
  const os = typeof body.os === "string" && ALLOWED_OS.has(body.os) ? body.os : null;
  const arch = typeof body.arch === "string" && ALLOWED_ARCH.has(body.arch) ? body.arch : null;
  const uiLanguage = normalizeUiLanguage(body.uiLanguage);

  // Only aggregate Cloudflare edge country once per dailyActive heartbeat to prevent double counting.
  const country =
    dailyActive && typeof cfCountry === "string" && COUNTRY_PATTERN.test(cfCountry.toUpperCase())
      ? cfCountry.toUpperCase()
      : null;

  const surfaces = sanitizeAllowedList(body.surfaces, ALLOWED_SURFACES, 12);
  const harnesses = sanitizeAllowedList(body.harnesses, ALLOWED_HARNESSES, 32);
  const remoteAccess = sanitizeAllowedList(body.remoteAccess, ALLOWED_REMOTE_ACCESS_CHANNELS, 12);
  const starPromptEvents = sanitizeAllowedList(
    body.starPromptEvents,
    ALLOWED_STAR_PROMPT_EVENTS,
    8,
  );

  const hasSignal =
    dailyActive ||
    weeklyActive ||
    monthlyActive ||
    newInstall ||
    retainedD1 ||
    retainedD7 ||
    remoteAny ||
    appVersion !== null ||
    codexDesktopVersion !== null ||
    os !== null ||
    arch !== null ||
    uiLanguage !== null ||
    surfaces.length > 0 ||
    harnesses.length > 0 ||
    remoteAccess.length > 0 ||
    starPromptEvents.length > 0;

  if (!hasSignal) {
    return { ok: false, error: "Empty telemetry payload" };
  }

  return {
    ok: true,
    data: {
      dailyActive,
      weeklyActive,
      monthlyActive,
      newInstall,
      retainedD1,
      retainedD7,
      remoteAny,
      appVersion,
      codexDesktopVersion,
      os,
      arch,
      uiLanguage,
      country,
      surfaces,
      harnesses,
      remoteAccess,
      starPromptEvents,
    },
  };
}

export async function readBoundedJson(request, maxBytes = MAX_HEARTBEAT_BYTES) {
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, status: 413, error: "Payload too large" };
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    return { ok: false, status: 413, error: "Payload too large" };
  }
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON" };
  }
}

function incDailyStmt(db, day, metric, dim, delta = 1) {
  return db
    .prepare(
      `INSERT INTO daily_metrics (day, metric, dim, count) VALUES (?, ?, ?, ?)
       ON CONFLICT(day, metric, dim) DO UPDATE SET count = MAX(0, count + excluded.count)`,
    )
    .bind(day, metric, dim, delta);
}

function incPeriodStmt(db, periodType, periodKey, metric, dim, delta = 1) {
  return db
    .prepare(
      `INSERT INTO period_metrics (period_type, period_key, metric, dim, count) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(period_type, period_key, metric, dim) DO UPDATE SET count = MAX(0, count + excluded.count)`,
    )
    .bind(periodType, periodKey, metric, dim, delta);
}

/**
 * Pure zero-ID aggregate counter update.
 * Deduplication happens strictly on the client; the server writes only aggregate deltas.
 */
export async function recordHeartbeat(db, heartbeat, nowMs = Date.now()) {
  const day = utcDayString(nowMs);
  const week = isoWeekString(day);
  const month = utcMonthString(day);
  const statements = [];

  if (heartbeat.newInstall) {
    statements.push(incDailyStmt(db, day, "new_users", "_all", 1));
    statements.push(incPeriodStmt(db, "lifetime", "_all", "total_installs", "_all", 1));
  }
  if (heartbeat.dailyActive) {
    statements.push(incDailyStmt(db, day, "dau", "_all", 1));
  }
  if (heartbeat.weeklyActive) {
    statements.push(incPeriodStmt(db, "week", week, "wau", "_all", 1));
  }
  if (heartbeat.monthlyActive) {
    statements.push(incPeriodStmt(db, "month", month, "mau", "_all", 1));
  }
  if (heartbeat.retainedD1) {
    statements.push(incDailyStmt(db, addUtcDays(day, -1), "ret_d1", "_all", 1));
  }
  if (heartbeat.retainedD7) {
    statements.push(incDailyStmt(db, addUtcDays(day, -7), "ret_d7", "_all", 1));
  }

  if (heartbeat.appVersion) {
    statements.push(incDailyStmt(db, day, "app_version", heartbeat.appVersion, 1));
  }
  if (heartbeat.codexDesktopVersion) {
    statements.push(incDailyStmt(db, day, "codex_version", heartbeat.codexDesktopVersion, 1));
  }
  if (heartbeat.os) {
    statements.push(incDailyStmt(db, day, "os", heartbeat.os, 1));
  }
  if (heartbeat.os && heartbeat.arch) {
    statements.push(incDailyStmt(db, day, "os_arch", `${heartbeat.os}-${heartbeat.arch}`, 1));
  }
  if (heartbeat.uiLanguage) {
    statements.push(incDailyStmt(db, day, "ui_language", heartbeat.uiLanguage, 1));
  }
  if (heartbeat.country) {
    statements.push(incDailyStmt(db, day, "country", heartbeat.country, 1));
  }

  for (const surface of heartbeat.surfaces) {
    statements.push(incDailyStmt(db, day, "surface", surface, 1));
  }
  for (const harness of heartbeat.harnesses) {
    statements.push(incDailyStmt(db, day, "harness", harness, 1));
  }
  for (const channel of heartbeat.remoteAccess) {
    statements.push(incDailyStmt(db, day, "remote_access", channel, 1));
  }
  if (heartbeat.remoteAny) {
    statements.push(incDailyStmt(db, day, "remote_access", "_any", 1));
  }
  for (const event of heartbeat.starPromptEvents ?? []) {
    statements.push(incDailyStmt(db, day, "star_prompt", event, 1));
    statements.push(incPeriodStmt(db, "lifetime", "_all", "star_prompt", event, 1));
  }

  if (statements.length > 0) {
    await db.batch(statements);
  }
  return { ok: true, day };
}

export async function recordExtensionInstallD1(db, id, nowMs = Date.now()) {
  const day = utcDayString(nowMs);
  const nowIso = new Date(nowMs).toISOString();
  const [, , row] = await db.batch([
    db
      .prepare(
        `INSERT INTO extension_downloads (id, downloads, updated_at) VALUES (?, 1, ?)
         ON CONFLICT(id) DO UPDATE SET downloads = downloads + 1, updated_at = excluded.updated_at`,
      )
      .bind(id, nowIso),
    db
      .prepare(
        `INSERT INTO extension_downloads_daily (day, id, downloads) VALUES (?, ?, 1)
         ON CONFLICT(day, id) DO UPDATE SET downloads = downloads + 1`,
      )
      .bind(day, id),
    db.prepare(`SELECT downloads FROM extension_downloads WHERE id = ?`).bind(id),
  ]);
  const downloads = Number(row?.results?.[0]?.downloads ?? 1);
  return { id, downloads };
}

export async function readExtensionStatsD1(db, nowMs = Date.now()) {
  const today = utcDayString(nowMs);
  const startDay = addUtcDays(today, -6);
  const [totalResult, recentResult, likes] = await Promise.all([
    db.prepare(`SELECT id, downloads FROM extension_downloads ORDER BY id ASC`).all(),
    db
      .prepare(
        `SELECT id, SUM(downloads) AS downloads
         FROM extension_downloads_daily
         WHERE day >= ? AND day <= ?
         GROUP BY id
         ORDER BY id ASC`,
      )
      .bind(startDay, today)
      .all(),
    readExtensionLikesMapD1(db).catch(() => Object.create(null)),
  ]);
  const downloads = Object.create(null);
  for (const row of totalResult?.results ?? []) {
    if (
      typeof row?.id === "string" &&
      EXTENSION_ID_PATTERN.test(row.id) &&
      typeof row.downloads === "number" &&
      Number.isSafeInteger(row.downloads) &&
      row.downloads >= 0
    ) {
      downloads[row.id] = row.downloads;
    }
  }
  const downloads7d = Object.create(null);
  for (const row of recentResult?.results ?? []) {
    const count = Number(row?.downloads);
    if (
      typeof row?.id === "string" &&
      EXTENSION_ID_PATTERN.test(row.id) &&
      Number.isSafeInteger(count) &&
      count > 0
    ) {
      downloads7d[row.id] = count;
    }
  }
  return {
    generatedAt: new Date(nowMs).toISOString(),
    downloads,
    downloads7d,
    likes,
  };
}

const extensionLikesTableReady = new WeakSet();

export async function ensureExtensionLikesTableD1(db) {
  if (extensionLikesTableReady.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS extension_likes (
        id TEXT PRIMARY KEY,
        likes INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      )`,
    )
    .run();
  extensionLikesTableReady.add(db);
}

function isMissingTableError(error, tableName) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const lower = message.toLowerCase();
  return lower.includes("no such table") && lower.includes(tableName);
}

async function readExtensionLikesMapD1(db) {
  try {
    await ensureExtensionLikesTableD1(db);
    const result = await db
      .prepare(`SELECT id, likes FROM extension_likes ORDER BY id ASC`)
      .all();
    const likes = Object.create(null);
    for (const row of result?.results ?? []) {
      if (
        typeof row?.id === "string" &&
        EXTENSION_ID_PATTERN.test(row.id) &&
        typeof row.likes === "number" &&
        Number.isSafeInteger(row.likes) &&
        row.likes >= 0
      ) {
        likes[row.id] = row.likes;
      }
    }
    return likes;
  } catch (error) {
    if (isMissingTableError(error, "extension_likes")) {
      return Object.create(null);
    }
    throw error;
  }
}

export async function readExtensionLikesD1(db, nowMs = Date.now()) {
  const likes = await readExtensionLikesMapD1(db);
  return {
    generatedAt: new Date(nowMs).toISOString(),
    likes,
  };
}

export async function recordExtensionLikeD1(db, id, delta = 1, nowMs = Date.now()) {
  if (typeof id !== "string" || !EXTENSION_ID_PATTERN.test(id)) {
    throw new Error("Invalid extension ID");
  }
  if (typeof delta !== "number" || !Number.isSafeInteger(delta) || delta < 1 || delta > 5) {
    throw new Error("Invalid like delta");
  }
  await ensureExtensionLikesTableD1(db);
  const nowIso = new Date(nowMs).toISOString();
  const [, row] = await db.batch([
    db
      .prepare(
        `INSERT INTO extension_likes (id, likes, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET likes = likes + excluded.likes, updated_at = excluded.updated_at`,
      )
      .bind(id, delta, nowIso),
    db.prepare(`SELECT likes FROM extension_likes WHERE id = ?`).bind(id),
  ]);
  const likes = Number(row?.results?.[0]?.likes ?? delta);
  return { ok: true, id, likes };
}

const roleLikesTableReady = new WeakSet();

export async function ensureRoleLikesTableD1(db) {
  if (roleLikesTableReady.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS role_likes (
        slug TEXT PRIMARY KEY,
        likes INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      )`,
    )
    .run();
  roleLikesTableReady.add(db);
}

export async function readRoleLikesD1(db, nowMs = Date.now()) {
  await ensureRoleLikesTableD1(db);
  const result = await db
    .prepare(`SELECT slug, likes FROM role_likes ORDER BY slug ASC`)
    .all();
  const likes = Object.create(null);
  for (const row of result?.results ?? []) {
    if (
      typeof row?.slug === "string" &&
      ROLE_SLUG_PATTERN.test(row.slug) &&
      typeof row.likes === "number" &&
      Number.isSafeInteger(row.likes) &&
      row.likes >= 0
    ) {
      likes[row.slug] = row.likes;
    }
  }
  return {
    generatedAt: new Date(nowMs).toISOString(),
    likes,
  };
}

export async function recordRoleLikeD1(db, slug, delta = 1, nowMs = Date.now()) {
  if (typeof slug !== "string" || !ROLE_SLUG_PATTERN.test(slug)) {
    throw new Error("Invalid role slug");
  }
  if (typeof delta !== "number" || !Number.isSafeInteger(delta) || delta < 1 || delta > 5) {
    throw new Error("Invalid like delta");
  }
  await ensureRoleLikesTableD1(db);
  const nowIso = new Date(nowMs).toISOString();
  const [, row] = await db.batch([
    db
      .prepare(
        `INSERT INTO role_likes (slug, likes, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET likes = likes + excluded.likes, updated_at = excluded.updated_at`,
      )
      .bind(slug, delta, nowIso),
    db.prepare(`SELECT likes FROM role_likes WHERE slug = ?`).bind(slug),
  ]);
  const likes = Number(row?.results?.[0]?.likes ?? delta);
  return { ok: true, slug, likes };
}

export async function readWorkerMetaD1(db, key) {
  if (!db) return null;
  try {
    const row = await db.prepare(`SELECT value FROM worker_meta WHERE key = ?`).bind(key).first();
    if (typeof row?.value !== "string") return null;
    const parsed = JSON.parse(row.value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function writeWorkerMetaD1(db, key, value, nowMs = Date.now()) {
  if (!db) return;
  try {
    await db
      .prepare(
        `INSERT INTO worker_meta (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .bind(key, JSON.stringify(value), new Date(nowMs).toISOString())
      .run();
  } catch {
    // Preserve availability on transient metadata write failures.
  }
}

// --- Sponsor redirect allowlist & privacy-safe click analytics ---

export function resolveSponsorTarget(rawSlug) {
  if (typeof rawSlug !== "string") return null;
  const trimmed = rawSlug.trim().replace(/\/$/u, "");
  if (!trimmed || trimmed.includes("/")) return null;
  return SPONSOR_MAP.get(trimmed.toLowerCase()) ?? null;
}

export function normalizeSponsorSource(rawSource) {
  if (typeof rawSource !== "string") return "direct";
  const trimmed = rawSource.trim().toLowerCase();
  if (!trimmed || trimmed === "direct") return "direct";
  return ALLOWED_SPONSOR_SOURCES.has(trimmed) ? trimmed : "other";
}

export function normalizeSponsorCountry(cfCountry) {
  if (typeof cfCountry !== "string") return null;
  const upper = cfCountry.trim().toUpperCase();
  return COUNTRY_PATTERN.test(upper) ? upper : null;
}

export function isAutomatedSponsorRequest(request) {
  if (!request || request.method !== "GET") return true;
  const headers = request.headers;
  for (const name of ["sec-purpose", "purpose", "x-purpose", "x-moz"]) {
    const val = headers.get(name);
    if (val && PREFETCH_HEADER_PATTERN.test(val)) return true;
  }
  const ua = headers.get("user-agent") || "";
  if (ua && SPONSOR_BOT_UA_PATTERN.test(ua)) return true;
  return false;
}

export async function computeDailySponsorVisitorHash(request, day, slug, salt = "") {
  const headers = request.headers;
  const cfIp = headers.get("cf-connecting-ip")?.trim() || "";
  const xff = headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "";
  const clientIp = cfIp || xff;
  const ua = (headers.get("user-agent") || "").trim().slice(0, 128);
  const acceptLang = (headers.get("accept-language") || "").trim().slice(0, 32);
  const effectiveSalt = (typeof salt === "string" && salt.trim()) || "codexhost-sponsor-uv-v1";
  const material = `sponsor-uv:v1|${effectiveSalt}|${day}|${slug}|${clientIp}|${ua}|${acceptLang}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(material));
  return toHex(digest).slice(0, 32);
}

const sponsorTablesReady = new WeakSet();

export async function ensureSponsorTablesD1(db) {
  if (sponsorTablesReady.has(db)) return;
  await db.batch([
    db.prepare(
      `CREATE TABLE IF NOT EXISTS sponsor_clicks (
        slug TEXT PRIMARY KEY,
        clicks INTEGER NOT NULL DEFAULT 0,
        unique_clicks INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      )`,
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS sponsor_clicks_daily (
        day TEXT NOT NULL,
        slug TEXT NOT NULL,
        clicks INTEGER NOT NULL DEFAULT 0,
        unique_clicks INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, slug)
      )`,
    ),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_sponsor_clicks_daily_day
        ON sponsor_clicks_daily(day)`,
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS sponsor_clicks_dims_daily (
        day TEXT NOT NULL,
        slug TEXT NOT NULL,
        dim_type TEXT NOT NULL,
        dim_value TEXT NOT NULL,
        clicks INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, slug, dim_type, dim_value)
      )`,
    ),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_sponsor_clicks_dims_daily_day
        ON sponsor_clicks_dims_daily(day)`,
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS sponsor_click_dedup (
        day TEXT NOT NULL,
        slug TEXT NOT NULL,
        visitor_hash TEXT NOT NULL,
        PRIMARY KEY (day, slug, visitor_hash)
      )`,
    ),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_sponsor_click_dedup_day
        ON sponsor_click_dedup(day)`,
    ),
  ]);
  sponsorTablesReady.add(db);
}

export async function recordSponsorClickD1(
  db,
  { slug, source = "direct", country = null, visitorHash, nowMs = Date.now() },
) {
  if (!SPONSOR_MAP.has(slug)) {
    throw new Error("Unknown sponsor slug");
  }
  await ensureSponsorTablesD1(db);
  const day = utcDayString(nowMs);
  const nowIso = new Date(nowMs).toISOString();
  const normalizedSource = normalizeSponsorSource(source);
  const normalizedCountry = normalizeSponsorCountry(country);

  let uvDelta = 1;
  if (typeof visitorHash === "string" && visitorHash.length > 0) {
    const dedupRes = await db
      .prepare(
        `INSERT OR IGNORE INTO sponsor_click_dedup (day, slug, visitor_hash) VALUES (?, ?, ?)`,
      )
      .bind(day, slug, visitorHash)
      .run();
    uvDelta = Number(dedupRes?.meta?.changes ?? 0) > 0 ? 1 : 0;
  }

  const pruneBeforeDay = addUtcDays(day, -1);
  const statements = [
    db
      .prepare(
        `INSERT INTO sponsor_clicks (slug, clicks, unique_clicks, updated_at) VALUES (?, 1, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET
           clicks = clicks + 1,
           unique_clicks = unique_clicks + excluded.unique_clicks,
           updated_at = excluded.updated_at`,
      )
      .bind(slug, uvDelta, nowIso),
    db
      .prepare(
        `INSERT INTO sponsor_clicks_daily (day, slug, clicks, unique_clicks) VALUES (?, ?, 1, ?)
         ON CONFLICT(day, slug) DO UPDATE SET
           clicks = clicks + 1,
           unique_clicks = unique_clicks + excluded.unique_clicks`,
      )
      .bind(day, slug, uvDelta),
    db
      .prepare(
        `INSERT INTO sponsor_clicks_dims_daily (day, slug, dim_type, dim_value, clicks) VALUES (?, ?, 'source', ?, 1)
         ON CONFLICT(day, slug, dim_type, dim_value) DO UPDATE SET clicks = clicks + 1`,
      )
      .bind(day, slug, normalizedSource),
    db.prepare(`DELETE FROM sponsor_click_dedup WHERE day < ?`).bind(pruneBeforeDay),
  ];

  if (normalizedCountry) {
    statements.push(
      db
        .prepare(
          `INSERT INTO sponsor_clicks_dims_daily (day, slug, dim_type, dim_value, clicks) VALUES (?, ?, 'country', ?, 1)
           ON CONFLICT(day, slug, dim_type, dim_value) DO UPDATE SET clicks = clicks + 1`,
        )
        .bind(day, slug, normalizedCountry),
    );
  }

  await db.batch(statements);
  return {
    ok: true,
    day,
    slug,
    source: normalizedSource,
    country: normalizedCountry,
    isUnique: uvDelta === 1,
  };
}

function buildEmptySponsorOverview(dayList) {
  return {
    summary: {
      totalClicks: 0,
      totalUniqueClicks: 0,
      rangeClicks: 0,
      rangeUniqueClicks: 0,
      todayClicks: 0,
      todayUniqueClicks: 0,
    },
    items: SPONSOR_LIST.map((s) => ({
      slug: s.slug,
      name: s.name,
      url: s.url,
      goPath: `/go/${s.slug}`,
      active: true,
      totalClicks: 0,
      totalUniqueClicks: 0,
      rangeClicks: 0,
      rangeUniqueClicks: 0,
      todayClicks: 0,
      todayUniqueClicks: 0,
      updatedAt: null,
      sources: { today: [], range: [] },
      countries: { today: [], range: [] },
    })),
    series: dayList.map((day) => ({
      day,
      clicks: 0,
      uniqueClicks: 0,
      bySlug: Object.fromEntries(SPONSOR_LIST.map((s) => [s.slug, 0])),
    })),
    breakdowns: {
      sources: { today: [], range: [] },
      countries: { today: [], range: [] },
    },
  };
}

async function querySponsorOverviewD1(db, startDay, today, dayList) {
  try {
    await ensureSponsorTablesD1(db);
    const [totalsRes, dailyRes, dimsRes] = await Promise.all([
      db
        .prepare(`SELECT slug, clicks, unique_clicks, updated_at FROM sponsor_clicks`)
        .all(),
      db
        .prepare(
          `SELECT day, slug, clicks, unique_clicks FROM sponsor_clicks_daily WHERE day >= ? AND day <= ?`,
        )
        .bind(startDay, today)
        .all(),
      db
        .prepare(
          `SELECT day, slug, dim_type, dim_value, clicks FROM sponsor_clicks_dims_daily WHERE day >= ? AND day <= ?`,
        )
        .bind(startDay, today)
        .all(),
    ]);

    const itemMap = new Map();
    const ensureItem = (slug) => {
      let item = itemMap.get(slug);
      if (!item) {
        const meta = SPONSOR_MAP.get(slug);
        item = {
          slug,
          name: meta?.name ?? slug,
          url: meta?.url ?? null,
          goPath: `/go/${slug}`,
          active: Boolean(meta),
          totalClicks: 0,
          totalUniqueClicks: 0,
          rangeClicks: 0,
          rangeUniqueClicks: 0,
          todayClicks: 0,
          todayUniqueClicks: 0,
          updatedAt: null,
          sourceRangeMap: new Map(),
          sourceTodayMap: new Map(),
          countryRangeMap: new Map(),
          countryTodayMap: new Map(),
        };
        itemMap.set(slug, item);
      }
      return item;
    };

    for (const s of SPONSOR_LIST) ensureItem(s.slug);

    for (const row of totalsRes?.results ?? []) {
      if (typeof row?.slug !== "string" || !row.slug) continue;
      const item = ensureItem(row.slug);
      item.totalClicks = Number(row.clicks) || 0;
      item.totalUniqueClicks = Number(row.unique_clicks) || 0;
      item.updatedAt = typeof row.updated_at === "string" ? row.updated_at : null;
    }

    const allSlugs = [...itemMap.keys()];
    const dayIndex = new Map(dayList.map((d, idx) => [d, idx]));
    const series = dayList.map((day) => ({
      day,
      clicks: 0,
      uniqueClicks: 0,
      bySlug: Object.fromEntries(allSlugs.map((slug) => [slug, 0])),
    }));

    for (const row of dailyRes?.results ?? []) {
      if (typeof row?.slug !== "string" || !row.slug) continue;
      const clicks = Number(row.clicks) || 0;
      const uniqueClicks = Number(row.unique_clicks) || 0;
      if (clicks <= 0 && uniqueClicks <= 0) continue;
      const item = ensureItem(row.slug);
      item.rangeClicks += clicks;
      item.rangeUniqueClicks += uniqueClicks;
      if (row.day === today) {
        item.todayClicks += clicks;
        item.todayUniqueClicks += uniqueClicks;
      }
      const idx = dayIndex.get(row.day);
      if (idx !== undefined) {
        series[idx].clicks += clicks;
        series[idx].uniqueClicks += uniqueClicks;
        series[idx].bySlug[row.slug] = (series[idx].bySlug[row.slug] ?? 0) + clicks;
      }
    }

    const totalSourcesRange = new Map();
    const totalSourcesToday = new Map();
    const totalCountriesRange = new Map();
    const totalCountriesToday = new Map();

    const incMap = (map, key, delta) => {
      map.set(key, (map.get(key) ?? 0) + delta);
    };

    for (const row of dimsRes?.results ?? []) {
      if (typeof row?.slug !== "string" || typeof row?.dim_value !== "string") continue;
      const clicks = Number(row.clicks) || 0;
      if (clicks <= 0) continue;
      const item = ensureItem(row.slug);
      if (row.dim_type === "source") {
        incMap(item.sourceRangeMap, row.dim_value, clicks);
        incMap(totalSourcesRange, row.dim_value, clicks);
        if (row.day === today) {
          incMap(item.sourceTodayMap, row.dim_value, clicks);
          incMap(totalSourcesToday, row.dim_value, clicks);
        }
      } else if (row.dim_type === "country") {
        incMap(item.countryRangeMap, row.dim_value, clicks);
        incMap(totalCountriesRange, row.dim_value, clicks);
        if (row.day === today) {
          incMap(item.countryTodayMap, row.dim_value, clicks);
          incMap(totalCountriesToday, row.dim_value, clicks);
        }
      }
    }

    const configOrder = new Map(SPONSOR_LIST.map((s, i) => [s.slug, i]));
    const items = [...itemMap.values()]
      .sort((a, b) => {
        if (b.rangeClicks !== a.rangeClicks) return b.rangeClicks - a.rangeClicks;
        if (b.totalClicks !== a.totalClicks) return b.totalClicks - a.totalClicks;
        const orderA = configOrder.has(a.slug) ? configOrder.get(a.slug) : Number.MAX_SAFE_INTEGER;
        const orderB = configOrder.has(b.slug) ? configOrder.get(b.slug) : Number.MAX_SAFE_INTEGER;
        if (orderA !== orderB) return orderA - orderB;
        return a.slug.localeCompare(b.slug);
      })
      .map((item) => ({
        slug: item.slug,
        name: item.name,
        url: item.url,
        goPath: item.goPath,
        active: item.active,
        totalClicks: item.totalClicks,
        totalUniqueClicks: item.totalUniqueClicks,
        rangeClicks: item.rangeClicks,
        rangeUniqueClicks: item.rangeUniqueClicks,
        todayClicks: item.todayClicks,
        todayUniqueClicks: item.todayUniqueClicks,
        updatedAt: item.updatedAt,
        sources: {
          today: sortBreakdown(item.sourceTodayMap),
          range: sortBreakdown(item.sourceRangeMap),
        },
        countries: {
          today: sortBreakdown(item.countryTodayMap),
          range: sortBreakdown(item.countryRangeMap),
        },
      }));

    let totalClicks = 0;
    let totalUniqueClicks = 0;
    let rangeClicks = 0;
    let rangeUniqueClicks = 0;
    let todayClicks = 0;
    let todayUniqueClicks = 0;
    for (const item of items) {
      totalClicks += item.totalClicks;
      totalUniqueClicks += item.totalUniqueClicks;
      rangeClicks += item.rangeClicks;
      rangeUniqueClicks += item.rangeUniqueClicks;
      todayClicks += item.todayClicks;
      todayUniqueClicks += item.todayUniqueClicks;
    }

    return {
      summary: {
        totalClicks,
        totalUniqueClicks,
        rangeClicks,
        rangeUniqueClicks,
        todayClicks,
        todayUniqueClicks,
      },
      items,
      series,
      breakdowns: {
        sources: {
          today: sortBreakdown(totalSourcesToday),
          range: sortBreakdown(totalSourcesRange),
        },
        countries: {
          today: sortBreakdown(totalCountriesToday),
          range: sortBreakdown(totalCountriesRange),
        },
      },
    };
  } catch {
    return buildEmptySponsorOverview(dayList);
  }
}

function buildDaySeries(startDay, days) {
  const list = [];
  for (let i = 0; i < days; i += 1) {
    list.push(addUtcDays(startDay, i));
  }
  return list;
}

function sortBreakdown(map) {
  return [...map.entries()]
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([dim, count]) => ({ dim, count }));
}

export async function queryDashboardOverview(db, requestedDays = 30, nowMs = Date.now()) {
  const days = Math.min(
    90,
    Math.max(1, Number.isFinite(requestedDays) ? Math.floor(requestedDays) : 30),
  );
  const today = utcDayString(nowMs);
  const startDay = addUtcDays(today, -(days - 1));
  const currentWeek = isoWeekString(today);
  const currentMonth = utcMonthString(today);

  const dayList = buildDaySeries(startDay, days);

  const [dailyMetricsRes, periodRes, extTotalRes, extDailyRes, syncMeta, sponsors, downloads] =
    await Promise.all([
      db
        .prepare(`SELECT day, metric, dim, count FROM daily_metrics WHERE day >= ? AND day <= ?`)
        .bind(startDay, today)
        .all(),
      db
        .prepare(
          `SELECT period_type, period_key, metric, dim, count FROM period_metrics
         WHERE period_type = 'lifetime'
            OR (period_type = 'week' AND period_key >= ?)
            OR (period_type = 'month' AND period_key >= ?)`,
        )
        .bind(isoWeekString(addUtcDays(today, -84)), utcMonthString(addUtcDays(today, -365)))
        .all(),
      db
        .prepare(
          `SELECT id, downloads, updated_at FROM extension_downloads ORDER BY downloads DESC, id ASC`,
        )
        .all(),
      db
        .prepare(
          `SELECT day, id, downloads FROM extension_downloads_daily WHERE day >= ? AND day <= ?`,
        )
        .bind(startDay, today)
        .all(),
      readWorkerMetaD1(db, "last-sync-check"),
      querySponsorOverviewD1(db, startDay, today, dayList),
      queryReleaseDownloadsOverviewD1(db, startDay, today, dayList),
    ]);

  const dayIndex = new Map(dayList.map((d, idx) => [d, idx]));
  const series = dayList.map((day) => ({
    day,
    dau: 0,
    newUsers: 0,
    retD1: 0,
    retD7: 0,
    remoteUsers: 0,
    officialRelayUsers: 0,
    selfHostedRelayUsers: 0,
    extensionInstalls: 0,
    starShown: 0,
    starClicked: 0,
    starDismissed: 0,
  }));

  const metricTotals = new Map();
  const metricLatestDay = new Map();
  const addAgg = (store, metric, dim, count) => {
    let map = store.get(metric);
    if (!map) {
      map = new Map();
      store.set(metric, map);
    }
    map.set(dim, (map.get(dim) ?? 0) + count);
  };

  for (const row of dailyMetricsRes?.results ?? []) {
    const idx = dayIndex.get(row.day);
    const count = Number(row.count) || 0;
    if (count <= 0) continue;

    if (idx !== undefined) {
      const point = series[idx];
      if (row.metric === "dau" && row.dim === "_all") point.dau = count;
      else if (row.metric === "new_users" && row.dim === "_all") point.newUsers = count;
      else if (row.metric === "ret_d1" && row.dim === "_all") point.retD1 = count;
      else if (row.metric === "ret_d7" && row.dim === "_all") point.retD7 = count;
      else if (row.metric === "remote_access" && row.dim === "_any") point.remoteUsers = count;
      else if (row.metric === "remote_access" && row.dim === "official-relay")
        point.officialRelayUsers = count;
      else if (row.metric === "remote_access" && row.dim === "self-hosted-relay")
        point.selfHostedRelayUsers = count;
      else if (row.metric === "star_prompt" && row.dim === "shown") point.starShown = count;
      else if (row.metric === "star_prompt" && row.dim === "clicked") point.starClicked = count;
      else if (row.metric === "star_prompt" && row.dim === "dismissed") point.starDismissed = count;
    }

    if (row.dim !== "_all" && row.dim !== "_any") {
      addAgg(metricTotals, row.metric, row.dim, count);
      if (row.day === today) {
        addAgg(metricLatestDay, row.metric, row.dim, count);
      }
    }
  }

  // Extension daily downloads in range.
  const extRangeDownloads = new Map();
  for (const row of extDailyRes?.results ?? []) {
    const count = Number(row.downloads) || 0;
    if (count <= 0) continue;
    const idx = dayIndex.get(row.day);
    if (idx !== undefined) series[idx].extensionInstalls += count;
    extRangeDownloads.set(row.id, (extRangeDownloads.get(row.id) ?? 0) + count);
  }

  let totalInstalls = 0;
  let wau = 0;
  let mau = 0;
  const starLifetime = {
    shown: 0,
    clicked: 0,
    starredGh: 0,
    openedBrowser: 0,
    dismissed: 0,
  };
  const weeklySeries = [];
  const monthlySeries = [];
  for (const row of periodRes?.results ?? []) {
    const count = Number(row.count) || 0;
    if (row.period_type === "lifetime" && row.metric === "total_installs") {
      totalInstalls += count;
    } else if (row.period_type === "lifetime" && row.metric === "star_prompt") {
      if (row.dim === "shown") starLifetime.shown += count;
      else if (row.dim === "clicked") starLifetime.clicked += count;
      else if (row.dim === "starred-gh") starLifetime.starredGh += count;
      else if (row.dim === "opened-browser") starLifetime.openedBrowser += count;
      else if (row.dim === "dismissed") starLifetime.dismissed += count;
    } else if (row.period_type === "week" && row.metric === "wau") {
      weeklySeries.push({ period: row.period_key, count });
      if (row.period_key === currentWeek) wau = count;
    } else if (row.period_type === "month" && row.metric === "mau") {
      monthlySeries.push({ period: row.period_key, count });
      if (row.period_key === currentMonth) mau = count;
    }
  }
  weeklySeries.sort((a, b) => a.period.localeCompare(b.period));
  monthlySeries.sort((a, b) => a.period.localeCompare(b.period));

  // Retention rates over eligible cohorts in window.
  let d1Base = 0;
  let d1Ret = 0;
  let d7Base = 0;
  let d7Ret = 0;
  for (const p of series) {
    const age = diffUtcDays(p.day, today);
    if (age >= 1) {
      d1Base += p.newUsers;
      d1Ret += p.retD1;
    }
    if (age >= 7) {
      d7Base += p.newUsers;
      d7Ret += p.retD7;
    }
  }

  let totalExtensionDownloads = 0;
  const extensions = (extTotalRes?.results ?? []).map((row) => {
    const total = Number(row.downloads) || 0;
    totalExtensionDownloads += total;
    return {
      id: row.id,
      downloads: total,
      rangeDownloads: extRangeDownloads.get(row.id) ?? 0,
      updatedAt: row.updated_at,
    };
  });

  const todayPoint = series[series.length - 1];
  const breakdownFor = (metric) => ({
    today: sortBreakdown(metricLatestDay.get(metric) ?? new Map()),
    range: sortBreakdown(metricTotals.get(metric) ?? new Map()),
  });

  const starRangeMap = metricTotals.get("star_prompt") ?? new Map();
  const starTodayMap = metricLatestDay.get("star_prompt") ?? new Map();
  const summarizeStarBucket = (shown, clicked, starredGh, openedBrowser, dismissed) => ({
    shown,
    clicked,
    notClicked: Math.max(0, shown - clicked),
    starredGh,
    openedBrowser,
    dismissed,
    clickRate: shown > 0 ? Number((clicked / shown).toFixed(4)) : null,
  });
  const starPrompt = {
    lifetime: summarizeStarBucket(
      starLifetime.shown,
      starLifetime.clicked,
      starLifetime.starredGh,
      starLifetime.openedBrowser,
      starLifetime.dismissed,
    ),
    range: summarizeStarBucket(
      starRangeMap.get("shown") ?? 0,
      starRangeMap.get("clicked") ?? 0,
      starRangeMap.get("starred-gh") ?? 0,
      starRangeMap.get("opened-browser") ?? 0,
      starRangeMap.get("dismissed") ?? 0,
    ),
    today: summarizeStarBucket(
      starTodayMap.get("shown") ?? 0,
      starTodayMap.get("clicked") ?? 0,
      starTodayMap.get("starred-gh") ?? 0,
      starTodayMap.get("opened-browser") ?? 0,
      starTodayMap.get("dismissed") ?? 0,
    ),
  };

  return {
    generatedAt: new Date(nowMs).toISOString(),
    today,
    days,
    storage: "d1",
    summary: {
      dauToday: todayPoint.dau,
      newUsersToday: todayPoint.newUsers,
      wau,
      mau,
      totalInstalls,
      remoteUsersToday: todayPoint.remoteUsers,
      totalExtensionDownloads,
      retention: {
        d1Rate: d1Base > 0 ? Number((d1Ret / d1Base).toFixed(4)) : null,
        d1Returned: d1Ret,
        d1Cohort: d1Base,
        d7Rate: d7Base > 0 ? Number((d7Ret / d7Base).toFixed(4)) : null,
        d7Returned: d7Ret,
        d7Cohort: d7Base,
      },
    },
    series,
    weeklySeries,
    monthlySeries,
    breakdowns: {
      surfaces: breakdownFor("surface"),
      harnesses: breakdownFor("harness"),
      remoteAccess: breakdownFor("remote_access"),
      appVersions: breakdownFor("app_version"),
      codexVersions: breakdownFor("codex_version"),
      os: breakdownFor("os"),
      osArch: breakdownFor("os_arch"),
      countries: breakdownFor("country"),
      uiLanguages: breakdownFor("ui_language"),
    },
    extensions,
    sponsors,
    downloads,
    starPrompt,
    sync: syncMeta ?? null,
  };
}

// --- Release download gateway validation & zero-ID aggregate counters ---

const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/iu;
const SEMVER_PATTERN =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u;

export function isSafeReleaseAssetName(asset) {
  return (
    typeof asset === "string" &&
    asset.length > 0 &&
    asset.length <= 128 &&
    !asset.includes("..") &&
    !asset.includes("/") &&
    !asset.includes("\\") &&
    RELEASE_ASSET_PATTERN.test(asset)
  );
}

export function compareSemver(a, b) {
  const ma = typeof a === "string" ? SEMVER_PATTERN.exec(a.trim()) : null;
  const mb = typeof b === "string" ? SEMVER_PATTERN.exec(b.trim()) : null;
  if (!ma && !mb) return 0;
  if (!ma) return -1;
  if (!mb) return 1;

  for (let i = 1; i <= 3; i += 1) {
    const diff = Number(ma[i]) - Number(mb[i]);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }

  const preA = ma[4];
  const preB = mb[4];
  if (!preA && !preB) return 0;
  if (!preA) return 1;
  if (!preB) return -1;

  const partsA = preA.split(".");
  const partsB = preB.split(".");
  const len = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < len; i += 1) {
    const idA = partsA[i];
    const idB = partsB[i];
    if (idA === undefined) return -1;
    if (idB === undefined) return 1;
    const numA = /^\d+$/u.test(idA);
    const numB = /^\d+$/u.test(idB);
    if (numA && numB) {
      const diff = Number(idA) - Number(idB);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    } else if (numA !== numB) {
      return numA ? -1 : 1;
    } else if (idA !== idB) {
      return idA < idB ? -1 : 1;
    }
  }
  return 0;
}

function sanitizeReleaseAssets(rawAssets) {
  if (!Array.isArray(rawAssets)) return [];
  const out = [];
  const seen = new Set();
  for (const item of rawAssets) {
    const name = typeof item?.name === "string" ? item.name.trim() : "";
    if (!isSafeReleaseAssetName(name) || seen.has(name)) continue;
    const size = Number(item?.size);
    if (!Number.isSafeInteger(size) || size <= 0) continue;
    seen.add(name);
    const entry = { name, size };
    if (typeof item?.sha256 === "string" && SHA256_HEX_PATTERN.test(item.sha256.trim())) {
      entry.sha256 = item.sha256.trim().toLowerCase();
    }
    out.push(entry);
  }
  return out;
}

function normalizeGitHubReleaseCandidate(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (raw.draft === true || raw.prerelease === true) return null;
  const tagName = typeof raw.tag_name === "string" ? raw.tag_name.trim() : "";
  if (!tagName || tagName.length > 40 || !RELEASE_TAG_PATTERN.test(tagName)) return null;
  const assets = sanitizeReleaseAssets(raw.assets);
  if (assets.length === 0) return null;
  const defaultReleaseUrl = `https://github.com/${RELEASE_REPO_OWNER}/${RELEASE_REPO_NAME}/releases/tag/${tagName}`;
  const releaseUrl =
    typeof raw.html_url === "string" &&
    raw.html_url.startsWith(`https://github.com/${RELEASE_REPO_OWNER}/${RELEASE_REPO_NAME}/releases/`)
      ? raw.html_url
      : defaultReleaseUrl;
  return {
    source: "github",
    tagName,
    version: tagName.replace(/^v/u, ""),
    publishedAt: typeof raw.published_at === "string" ? raw.published_at : "",
    releaseUrl,
    assets,
  };
}

function normalizeMirrorManifestCandidate(raw, source) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (raw.schemaVersion !== 1 || raw.prerelease === true) return null;
  const tagName = typeof raw.tagName === "string" ? raw.tagName.trim() : "";
  if (!tagName || tagName.length > 40 || !RELEASE_TAG_PATTERN.test(tagName)) return null;
  const assets = sanitizeReleaseAssets(raw.assets);
  if (assets.length === 0) return null;
  return {
    source,
    tagName,
    version: tagName.replace(/^v/u, ""),
    publishedAt: typeof raw.publishedAt === "string" ? raw.publishedAt : "",
    releaseUrl: `https://github.com/${RELEASE_REPO_OWNER}/${RELEASE_REPO_NAME}/releases/tag/${tagName}`,
    assets,
  };
}

export function selectLatestRelease({
  githubRelease = null,
  cnbManifest = null,
  r2Manifest = null,
  starsCount,
} = {}) {
  const candidates = [
    normalizeGitHubReleaseCandidate(githubRelease),
    normalizeMirrorManifestCandidate(r2Manifest, "r2"),
    normalizeMirrorManifestCandidate(cnbManifest, "cnb"),
  ].filter(Boolean);
  if (candidates.length === 0) return null;

  // Pick the highest SemVer; on equal SemVer, preserve source priority (github > r2 > cnb).
  let winner = candidates[0];
  for (let i = 1; i < candidates.length; i += 1) {
    if (compareSemver(candidates[i].version, winner.version) > 0) {
      winner = candidates[i];
    }
  }

  // Enrich missing publishedAt / sha256 from any peer source at the same SemVer.
  const tiedPeers = candidates.filter(
    (candidate) => candidate !== winner && compareSemver(candidate.version, winner.version) === 0,
  );
  if (tiedPeers.length > 0) {
    const shaByName = new Map();
    let publishedAt = winner.publishedAt;
    for (const peer of tiedPeers) {
      if (!publishedAt && peer.publishedAt) publishedAt = peer.publishedAt;
      for (const asset of peer.assets) {
        if (asset.sha256 && !shaByName.has(asset.name)) {
          shaByName.set(asset.name, asset.sha256);
        }
      }
    }
    winner = {
      ...winner,
      publishedAt,
      assets: winner.assets.map((asset) => {
        const sha256 = asset.sha256 || shaByName.get(asset.name);
        return sha256 ? { ...asset, sha256 } : asset;
      }),
    };
  }

  const payload = {
    schemaVersion: 1,
    tagName: winner.tagName,
    version: winner.version,
    publishedAt: winner.publishedAt,
    releaseUrl: winner.releaseUrl,
    source: winner.source,
    assets: winner.assets,
  };
  if (typeof starsCount === "number" && Number.isSafeInteger(starsCount) && starsCount > 0) {
    payload.starsCount = starsCount;
  }
  return payload;
}

export function inferDownloadPlatformFromAsset(asset) {
  if (typeof asset !== "string" || !asset) return "other";
  const lower = asset.toLowerCase();
  if (lower.includes("macos-arm64")) return "macos-arm64";
  if (lower.includes("macos-x64")) return "macos-x64";
  if (lower.includes("windows-arm64")) return "windows-arm64";
  if (lower.includes("windows-x64")) return "windows-x64";
  if (lower.includes("relay-v2-linux-amd64")) return "relay-linux-amd64";
  if (lower.includes("relay-v2-linux-arm64")) return "relay-linux-arm64";
  if (lower.includes("linux-arm64")) return "linux-arm64";
  if (lower.includes("linux-x64")) return "linux-x64";
  if (lower.endsWith("android.apk") || lower.includes("-android.")) return "android";
  if (lower.endsWith(".dmg")) return "macos";
  if (lower.endsWith(".exe") || lower.endsWith(".msi")) return "windows";
  if (
    lower.endsWith(".tar.gz") ||
    lower.endsWith(".tgz") ||
    lower.endsWith(".appimage") ||
    lower.endsWith(".deb") ||
    lower.endsWith(".rpm")
  ) {
    return "linux";
  }
  return "other";
}

export function inferDownloadVersion(tag, asset) {
  if (typeof tag === "string" && tag !== "latest" && RELEASE_TAG_PATTERN.test(tag)) {
    return tag.replace(/^v/u, "");
  }
  if (typeof asset === "string") {
    const match = /^codexhost-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)-/u.exec(asset);
    if (match && match[1].length <= 40) return match[1];
  }
  return "latest";
}

export function isUnversionedCanonicalReleaseAsset(asset) {
  return typeof asset === "string" && UNVERSIONED_CANONICAL_ASSET_PATTERN.test(asset);
}

export function resolveLatestAssetFromPayload(payload, requestedAsset) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const tagName = typeof payload.tagName === "string" ? payload.tagName.trim() : "";
  if (!tagName || !RELEASE_TAG_PATTERN.test(tagName)) return null;
  const match = UNVERSIONED_CANONICAL_ASSET_PATTERN.exec(requestedAsset);
  if (!match) return null;
  const suffix = match[1];
  const version =
    typeof payload.version === "string" && payload.version.trim()
      ? payload.version.trim()
      : tagName.replace(/^v/u, "");
  const assets = Array.isArray(payload.assets) ? payload.assets : [];
  const suffixLower = `-${suffix.toLowerCase()}`;
  const matched = assets.find(
    (entry) =>
      typeof entry?.name === "string" &&
      isSafeReleaseAssetName(entry.name) &&
      entry.name.toLowerCase().endsWith(suffixLower),
  );
  const resolvedAsset = matched ? matched.name : `codexhost-${version}-${suffix}`;
  if (!isSafeReleaseAssetName(resolvedAsset)) return null;
  return {
    tag: tagName,
    version,
    asset: resolvedAsset,
  };
}

export function parseReleaseDownloadPath(pathname) {
  if (typeof pathname !== "string" || !pathname.startsWith("/dl/")) {
    return { ok: false, error: "Invalid download path" };
  }
  const rest = pathname.slice("/dl/".length);
  const parts = rest.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, error: "Expected /dl/<tag|latest>/<asset>" };
  }
  let tag;
  let asset;
  try {
    tag = decodeURIComponent(parts[0]);
    asset = decodeURIComponent(parts[1]);
  } catch {
    return { ok: false, error: "Invalid URL encoding" };
  }
  if (
    tag.includes("/") ||
    tag.includes("\\") ||
    tag.includes("..") ||
    (tag !== "latest" && (tag.length > 40 || !RELEASE_TAG_PATTERN.test(tag)))
  ) {
    return { ok: false, error: "Invalid release tag" };
  }
  if (!isSafeReleaseAssetName(asset)) {
    return { ok: false, error: "Invalid release asset" };
  }
  return {
    ok: true,
    tag,
    asset,
    version: inferDownloadVersion(tag, asset),
    platform: inferDownloadPlatformFromAsset(asset),
  };
}

export function buildReleaseDownloadUrl(source, tag, asset) {
  if (!ALLOWED_DOWNLOAD_SOURCES.has(source)) {
    throw new Error("Invalid download source");
  }
  if (tag !== "latest" && !RELEASE_TAG_PATTERN.test(tag)) {
    throw new Error("Invalid release tag");
  }
  if (!isSafeReleaseAssetName(asset)) {
    throw new Error("Invalid release asset");
  }
  if (source === "r2") {
    // R2 hosts versioned /releases/<tag>/<asset> objects only (not /releases/latest/<asset>).
    if (tag === "latest") {
      throw new Error("R2 download URL requires a versioned release tag");
    }
    return `${R2_RELEASES_BASE_URL}/${tag}/${asset}`;
  }
  if (source === "cnb") {
    return tag === "latest"
      ? `https://cnb.cool/${RELEASE_REPO_OWNER}/${RELEASE_REPO_NAME}/-/releases/latest/download/${asset}`
      : `https://cnb.cool/${RELEASE_REPO_OWNER}/${RELEASE_REPO_NAME}/-/releases/download/${tag}/${asset}`;
  }
  return tag === "latest"
    ? `https://github.com/${RELEASE_REPO_OWNER}/${RELEASE_REPO_NAME}/releases/latest/download/${asset}`
    : `https://github.com/${RELEASE_REPO_OWNER}/${RELEASE_REPO_NAME}/releases/download/${tag}/${asset}`;
}

export function isAutomatedDownloadRequest(request) {
  if (!request || request.method !== "GET") return true;
  const headers = request.headers;
  for (const name of ["sec-purpose", "purpose", "x-purpose", "x-moz"]) {
    const val = headers.get(name);
    if (val && PREFETCH_HEADER_PATTERN.test(val)) return true;
  }
  const ua = headers.get("user-agent") || "";
  if (ua && DOWNLOAD_CRAWLER_UA_PATTERN.test(ua)) return true;
  return false;
}

export function parseDownloadPingPayload(body, cfCountry) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Invalid JSON object" };
  }
  for (const key of Object.keys(body)) {
    const normalizedKey = key.toLowerCase().replaceAll("_", "").replaceAll("-", "");
    if (FORBIDDEN_IDENTIFIER_KEYS.has(normalizedKey)) {
      return { ok: false, error: "Client identifiers are not accepted" };
    }
    if (!ALLOWED_DOWNLOAD_PING_KEYS.has(key)) {
      return { ok: false, error: "Unsupported fields in download ping payload" };
    }
  }

  const rawVersion = sanitizeString(body.version, VERSION_PATTERN, 40);
  if (!rawVersion) {
    return { ok: false, error: "Invalid version" };
  }
  const version = rawVersion.replace(/^v(?=\d)/u, "");

  if (typeof body.source !== "string" || !ALLOWED_DOWNLOAD_SOURCES.has(body.source)) {
    return { ok: false, error: "Invalid source" };
  }
  const source = body.source;

  let channel = "app";
  if (body.channel !== undefined) {
    if (typeof body.channel !== "string" || !ALLOWED_DOWNLOAD_CHANNELS.has(body.channel)) {
      return { ok: false, error: "Invalid channel" };
    }
    channel = body.channel;
  }

  let asset = "";
  if (body.asset !== undefined) {
    if (typeof body.asset !== "string") {
      return { ok: false, error: "Invalid asset" };
    }
    const trimmedAsset = body.asset.trim();
    if (trimmedAsset) {
      if (!isSafeReleaseAssetName(trimmedAsset)) {
        return { ok: false, error: "Invalid asset" };
      }
      asset = trimmedAsset;
    }
  }

  let platform = "";
  if (body.platform !== undefined) {
    if (typeof body.platform !== "string" || !ALLOWED_DOWNLOAD_PLATFORMS.has(body.platform)) {
      return { ok: false, error: "Invalid platform" };
    }
    platform = body.platform;
  } else if (asset) {
    platform = inferDownloadPlatformFromAsset(asset);
  } else {
    return { ok: false, error: "Either platform or asset is required" };
  }

  const country = normalizeSponsorCountry(cfCountry) ?? "";

  return {
    ok: true,
    data: {
      version,
      asset,
      platform,
      source,
      channel,
      country,
    },
  };
}

const releaseDownloadsTableReady = new WeakSet();

export async function ensureReleaseDownloadsTableD1(db) {
  if (releaseDownloadsTableReady.has(db)) return;
  await db.batch([
    db.prepare(
      `CREATE TABLE IF NOT EXISTS release_downloads_daily (
        day TEXT NOT NULL,
        version TEXT NOT NULL,
        asset TEXT NOT NULL,
        platform TEXT NOT NULL,
        source TEXT NOT NULL,
        channel TEXT NOT NULL,
        country TEXT NOT NULL DEFAULT '',
        downloads INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, version, asset, platform, source, channel, country)
      )`,
    ),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_release_downloads_daily_day
        ON release_downloads_daily(day)`,
    ),
  ]);
  releaseDownloadsTableReady.add(db);
}

export async function recordReleaseDownloadD1(
  db,
  { version, asset = "", platform, source, channel, country = "", nowMs = Date.now() },
) {
  await ensureReleaseDownloadsTableD1(db);
  const day = utcDayString(nowMs);
  const normalizedCountry = normalizeSponsorCountry(country) ?? "";
  await db
    .prepare(
      `INSERT INTO release_downloads_daily (day, version, asset, platform, source, channel, country, downloads)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT(day, version, asset, platform, source, channel, country)
       DO UPDATE SET downloads = downloads + 1`,
    )
    .bind(day, version, asset, platform, source, channel, normalizedCountry)
    .run();
  return {
    ok: true,
    day,
    version,
    asset,
    platform,
    source,
    channel,
    country: normalizedCountry || null,
  };
}

export function formatCompactBadgeCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000) {
    const m = (n / 1_000_000).toFixed(1).replace(/\.0$/u, "");
    return `${m}M`;
  }
  if (n >= 10_000) {
    return `${Math.floor(n / 1_000)}k`;
  }
  if (n >= 1_000) {
    const k = (n / 1_000).toFixed(1).replace(/\.0$/u, "");
    return `${k}k`;
  }
  return String(Math.floor(n));
}

export async function readMirrorReleaseDownloadsTotalD1(db) {
  if (!db) return null;
  try {
    await ensureReleaseDownloadsTableD1(db);
    const row = await db
      .prepare(
        `SELECT COALESCE(SUM(downloads), 0) AS total
         FROM release_downloads_daily
         WHERE source != 'github'`,
      )
      .first();
    const total = Number(row?.total);
    return Number.isFinite(total) && total >= 0 ? Math.floor(total) : 0;
  } catch {
    return null;
  }
}

function buildEmptyReleaseDownloadsOverview(dayList) {
  return {
    summary: {
      totalDownloads: 0,
      rangeDownloads: 0,
      todayDownloads: 0,
      githubTotal: 0,
      cnbTotal: 0,
      r2Total: 0,
      webTotal: 0,
      appTotal: 0,
      githubRange: 0,
      cnbRange: 0,
      r2Range: 0,
      webRange: 0,
      appRange: 0,
    },
    series: dayList.map((day) => ({
      day,
      total: 0,
      github: 0,
      cnb: 0,
      r2: 0,
      web: 0,
      app: 0,
    })),
    breakdowns: {
      versions: { today: [], range: [], total: [] },
      platforms: { today: [], range: [], total: [] },
      assets: { today: [], range: [] },
      sources: { today: [], range: [], total: [] },
      channels: { today: [], range: [], total: [] },
      countries: { today: [], range: [] },
    },
  };
}

async function queryReleaseDownloadsOverviewD1(db, startDay, today, dayList) {
  try {
    await ensureReleaseDownloadsTableD1(db);
    const [lifetimeSourceChannelRes, lifetimeVersionPlatformRes, rangeRes] = await Promise.all([
      db
        .prepare(
          `SELECT source, channel, SUM(downloads) AS downloads
           FROM release_downloads_daily
           GROUP BY source, channel`,
        )
        .all(),
      db
        .prepare(
          `SELECT version, platform, SUM(downloads) AS downloads
           FROM release_downloads_daily
           GROUP BY version, platform`,
        )
        .all(),
      db
        .prepare(
          `SELECT day, version, asset, platform, source, channel, country, downloads
           FROM release_downloads_daily
           WHERE day >= ? AND day <= ?`,
        )
        .bind(startDay, today)
        .all(),
    ]);

    const incMap = (map, key, delta) => {
      if (!key || delta <= 0) return;
      map.set(key, (map.get(key) ?? 0) + delta);
    };

    let totalDownloads = 0;
    let githubTotal = 0;
    let cnbTotal = 0;
    let r2Total = 0;
    let webTotal = 0;
    let appTotal = 0;
    const sourcesTotal = new Map();
    const channelsTotal = new Map();

    for (const row of lifetimeSourceChannelRes?.results ?? []) {
      const count = Number(row?.downloads) || 0;
      if (count <= 0) continue;
      totalDownloads += count;
      if (row.source === "github") githubTotal += count;
      else if (row.source === "cnb") cnbTotal += count;
      else if (row.source === "r2") r2Total += count;
      if (row.channel === "web") webTotal += count;
      else if (row.channel === "app") appTotal += count;
      incMap(sourcesTotal, row.source, count);
      incMap(channelsTotal, row.channel, count);
    }

    const versionsTotal = new Map();
    const platformsTotal = new Map();
    for (const row of lifetimeVersionPlatformRes?.results ?? []) {
      const count = Number(row?.downloads) || 0;
      if (count <= 0) continue;
      incMap(versionsTotal, row.version, count);
      incMap(platformsTotal, row.platform, count);
    }

    const dayIndex = new Map(dayList.map((d, idx) => [d, idx]));
    const series = dayList.map((day) => ({
      day,
      total: 0,
      github: 0,
      cnb: 0,
      r2: 0,
      web: 0,
      app: 0,
    }));

    let rangeDownloads = 0;
    let todayDownloads = 0;
    let githubRange = 0;
    let cnbRange = 0;
    let r2Range = 0;
    let webRange = 0;
    let appRange = 0;

    const versionsRange = new Map();
    const versionsToday = new Map();
    const platformsRange = new Map();
    const platformsToday = new Map();
    const assetsRange = new Map();
    const assetsToday = new Map();
    const sourcesRange = new Map();
    const sourcesToday = new Map();
    const channelsRange = new Map();
    const channelsToday = new Map();
    const countriesRange = new Map();
    const countriesToday = new Map();

    for (const row of rangeRes?.results ?? []) {
      const count = Number(row?.downloads) || 0;
      if (count <= 0) continue;
      rangeDownloads += count;
      if (row.source === "github") githubRange += count;
      else if (row.source === "cnb") cnbRange += count;
      else if (row.source === "r2") r2Range += count;
      if (row.channel === "web") webRange += count;
      else if (row.channel === "app") appRange += count;

      const idx = dayIndex.get(row.day);
      if (idx !== undefined) {
        const pt = series[idx];
        pt.total += count;
        if (row.source === "github") pt.github += count;
        else if (row.source === "cnb") pt.cnb += count;
        else if (row.source === "r2") pt.r2 += count;
        if (row.channel === "web") pt.web += count;
        else if (row.channel === "app") pt.app += count;
      }

      incMap(versionsRange, row.version, count);
      incMap(platformsRange, row.platform, count);
      incMap(assetsRange, row.asset, count);
      incMap(sourcesRange, row.source, count);
      incMap(channelsRange, row.channel, count);
      incMap(countriesRange, row.country, count);

      if (row.day === today) {
        todayDownloads += count;
        incMap(versionsToday, row.version, count);
        incMap(platformsToday, row.platform, count);
        incMap(assetsToday, row.asset, count);
        incMap(sourcesToday, row.source, count);
        incMap(channelsToday, row.channel, count);
        incMap(countriesToday, row.country, count);
      }
    }

    return {
      summary: {
        totalDownloads,
        rangeDownloads,
        todayDownloads,
        githubTotal,
        cnbTotal,
        r2Total,
        webTotal,
        appTotal,
        githubRange,
        cnbRange,
        r2Range,
        webRange,
        appRange,
      },
      series,
      breakdowns: {
        versions: {
          today: sortBreakdown(versionsToday),
          range: sortBreakdown(versionsRange),
          total: sortBreakdown(versionsTotal),
        },
        platforms: {
          today: sortBreakdown(platformsToday),
          range: sortBreakdown(platformsRange),
          total: sortBreakdown(platformsTotal),
        },
        assets: {
          today: sortBreakdown(assetsToday),
          range: sortBreakdown(assetsRange),
        },
        sources: {
          today: sortBreakdown(sourcesToday),
          range: sortBreakdown(sourcesRange),
          total: sortBreakdown(sourcesTotal),
        },
        channels: {
          today: sortBreakdown(channelsToday),
          range: sortBreakdown(channelsRange),
          total: sortBreakdown(channelsTotal),
        },
        countries: {
          today: sortBreakdown(countriesToday),
          range: sortBreakdown(countriesRange),
        },
      },
    };
  } catch {
    return buildEmptyReleaseDownloadsOverview(dayList);
  }
}

// --- Dashboard authentication (HMAC-SHA256 signed session cookie + Bearer token) ---

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualString(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length, 1);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (aBytes[i % aBytes.length] ?? 0) ^ (bBytes[i % bBytes.length] ?? 0);
  }
  return diff === 0;
}

async function signSessionPayload(secret, payload) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return toHex(sig);
}

export async function createDashboardSessionCookie(secret, isHttps, nowMs = Date.now()) {
  const exp = Math.floor(nowMs / 1000) + DASHBOARD_SESSION_TTL_SECONDS;
  const payload = `v1.${exp}`;
  const sig = await signSessionPayload(secret, payload);
  const name = isHttps ? DASHBOARD_COOKIE_HTTPS : DASHBOARD_COOKIE_HTTP;
  const secureAttr = isHttps ? "; Secure" : "";
  return `${name}=${payload}.${sig}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${DASHBOARD_SESSION_TTL_SECONDS}${secureAttr}`;
}

export function clearDashboardSessionCookie(isHttps) {
  const name = isHttps ? DASHBOARD_COOKIE_HTTPS : DASHBOARD_COOKIE_HTTP;
  const secureAttr = isHttps ? "; Secure" : "";
  return `${name}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secureAttr}`;
}

function readCookie(request, name) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) return part.slice(idx + 1).trim();
  }
  return null;
}

export async function isDashboardAuthenticated(request, secret, nowMs = Date.now()) {
  if (!secret || typeof secret !== "string") return false;
  const auth = request.headers.get("authorization") || "";
  if (auth.startsWith("Bearer ")) {
    const candidate = auth.slice("Bearer ".length).trim();
    if (timingSafeEqualString(candidate, secret)) return true;
  }
  const url = new URL(request.url);
  const isHttps = url.protocol === "https:";
  const cookieVal = readCookie(request, isHttps ? DASHBOARD_COOKIE_HTTPS : DASHBOARD_COOKIE_HTTP);
  if (!cookieVal) return false;
  const parts = cookieVal.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const exp = Number(parts[1]);
  if (!Number.isSafeInteger(exp) || exp < Math.floor(nowMs / 1000)) return false;
  const expectedSig = await signSessionPayload(secret, `${parts[0]}.${parts[1]}`);
  return timingSafeEqualString(parts[2], expectedSig);
}

export function verifyDashboardToken(candidate, secret) {
  if (!secret || typeof secret !== "string" || typeof candidate !== "string") return false;
  return timingSafeEqualString(candidate.trim(), secret.trim());
}
