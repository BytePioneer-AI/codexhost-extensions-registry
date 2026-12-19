#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DAY_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_ROTATION_CONFIG = Object.freeze({
  targetSlots: 6,
  rotateCount: 2,
  anchorSlots: 2,
  anchorMinTenureDays: 7,
  rollingMinTenureDays: 3,
  cooldownDays: 14,
  maxStaleDays: 45,
  minDownloads7d: 10,
  minLikes: 2,
  newcomerWindowDays: 7,
  newcomerMinDownloads: 5,
  maxSameAuthor: 1,
  maxSamePrimaryCategory: 2,
  runnerUpLimit: 5,
});

const CATEGORY_LABELS_ZH = Object.freeze({
  appearance: "外观主题",
  interface: "界面增强",
  workflow: "效率与协作",
  analytics: "数据与统计",
  integrations: "外部集成",
  tools: "实用工具",
});

function parseTimestampMs(raw) {
  if (!raw || typeof raw !== "string") return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

function daysBetween(olderMs, newerMs) {
  if (olderMs === null || olderMs === undefined || !Number.isFinite(olderMs)) return null;
  return Math.max(0, (newerMs - olderMs) / DAY_MS);
}

/**
 * Parse `git log --format="COMMIT %H %cI" -p -- sources/*.json` output to extract
 * the most recent featured / unfeatured timestamps per extension ID.
 * Handles comma-only diffs where `"featured": true` is both removed and re-added
 * in the same file hunk without changing featured state.
 */
export function parseFeaturedHistoryFromGitPatch(patchText) {
  const history = new Map();
  if (!patchText || typeof patchText !== "string") return history;

  let currentTimestampMs = null;
  let currentId = null;
  let addedFeaturedTrue = false;
  let removedFeaturedTrue = false;

  const flushFile = () => {
    if (!currentId || currentTimestampMs === null) return;
    if (addedFeaturedTrue !== removedFeaturedTrue) {
      let record = history.get(currentId);
      if (!record) {
        record = { lastFeaturedAtMs: null, lastUnfeaturedAtMs: null };
        history.set(currentId, record);
      }
      if (addedFeaturedTrue && record.lastFeaturedAtMs === null) {
        record.lastFeaturedAtMs = currentTimestampMs;
      }
      if (removedFeaturedTrue && record.lastUnfeaturedAtMs === null) {
        record.lastUnfeaturedAtMs = currentTimestampMs;
      }
    }
    currentId = null;
    addedFeaturedTrue = false;
    removedFeaturedTrue = false;
  };

  for (const line of patchText.split(/\r?\n/u)) {
    if (line.startsWith("COMMIT ")) {
      flushFile();
      const parts = line.trim().split(/\s+/u);
      currentTimestampMs = parseTimestampMs(parts[2]);
      continue;
    }
    const diffMatch = /^diff --git a\/sources\/([^/\s]+)\.json b\/sources\/([^/\s]+)\.json$/u.exec(
      line,
    );
    if (diffMatch) {
      flushFile();
      currentId = diffMatch[2];
      continue;
    }
    if (!currentId) continue;
    if (/^\+\s*"featured"\s*:\s*true\b/u.test(line)) {
      addedFeaturedTrue = true;
    } else if (/^-\s*"featured"\s*:\s*true\b/u.test(line)) {
      removedFeaturedTrue = true;
    }
  }
  flushFile();
  return history;
}

export function loadFeaturedHistory(repoDir) {
  try {
    const out = execFileSync(
      "git",
      ["log", "--format=COMMIT %H %cI", "-p", "--", "sources/*.json"],
      {
        cwd: repoDir,
        encoding: "utf8",
        maxBuffer: 32 * 1024 * 1024,
      },
    );
    return parseFeaturedHistoryFromGitPatch(out);
  } catch {
    return new Map();
  }
}

export function loadSources(repoDir) {
  const sourcesDir = path.join(repoDir, "sources");
  const files = fs
    .readdirSync(sourcesDir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  const sources = new Map();
  for (const file of files) {
    const fullPath = path.join(sourcesDir, file);
    const parsed = JSON.parse(fs.readFileSync(fullPath, "utf8"));
    if (parsed && typeof parsed.id === "string") {
      sources.set(parsed.id, {
        ...parsed,
        _file: path.join("sources", file),
        _fullPath: fullPath,
      });
    }
  }
  return sources;
}

export function mergeCatalogAndStats(catalog, stats, sourcesMap) {
  const entries = new Map();
  for (const entry of catalog?.extensions ?? []) {
    if (!entry || typeof entry.id !== "string") continue;
    const source = sourcesMap.get(entry.id);
    if (!source) continue;
    const downloads =
      typeof stats?.downloads?.[entry.id] === "number"
        ? stats.downloads[entry.id]
        : (entry.downloads ?? 0);
    const downloads7d =
      typeof stats?.downloads7d?.[entry.id] === "number"
        ? stats.downloads7d[entry.id]
        : (entry.downloads7d ?? 0);
    const likes =
      typeof stats?.likes?.[entry.id] === "number" ? stats.likes[entry.id] : (entry.likes ?? 0);
    const archived = (source.archived ?? entry.archived) === true;
    entries.set(entry.id, {
      ...entry,
      downloads,
      downloads7d,
      likes,
      featured: source.featured === true && !archived,
      featuredOrder: typeof source.featuredOrder === "number" ? source.featuredOrder : undefined,
      featuredPinned: source.featuredPinned === true && source.featured === true && !archived,
      allowChildProcess: source.allowChildProcess === true,
      trustTier: source.trustTier ?? entry.trustTier ?? "community",
      ...(archived ? { archived: true } : {}),
    });
  }
  return entries;
}

export function getPrimaryCategory(entry) {
  return Array.isArray(entry.categories) && entry.categories.length > 0
    ? entry.categories[0]
    : "uncategorized";
}

export function isCrossPlatform(entry) {
  const targets = Array.isArray(entry.targets) ? entry.targets : [];
  if (!targets.includes("desktop") || !targets.includes("web")) return false;
  // Single-host appearance themes aren't truly cross-platform even with a shared settings page.
  if (entry.categories?.includes("appearance")) {
    const hasDesktop = Boolean(entry.apis?.desktop);
    const hasWeb = Boolean(entry.apis?.web);
    if (hasDesktop !== hasWeb) return false;
  }
  return true;
}

export function scoreRotationCandidate(entry, context) {
  const {
    nowMs,
    keptAuthors,
    keptCategories,
    config = DEFAULT_ROTATION_CONFIG,
  } = context;

  const downloads = Math.max(0, entry.downloads ?? 0);
  const downloads7d = Math.max(0, entry.downloads7d ?? 0);
  const likes = Math.max(0, entry.likes ?? 0);
  const stars = Math.max(0, entry.stars ?? 0);
  const publishedAgeDays = daysBetween(parseTimestampMs(entry.publishedAt), nowMs);
  const updatedAgeDays = daysBetween(parseTimestampMs(entry.updatedAt), nowMs);

  const trend = 0.65 * Math.log10(downloads7d + 1);
  const historyTerm = 0.15 * Math.log10(downloads + 1);
  const likeTerm = 0.25 * Math.log10(likes + 1);
  const likeRate =
    likes >= 2 && downloads7d >= 25
      ? 0.1 * Math.min(1, (likes / Math.max(25, downloads7d)) * 5)
      : 0;

  const newcomerBoost =
    publishedAgeDays !== null && publishedAgeDays < 10
      ? 0.25 * Math.max(0, 1 - publishedAgeDays / 10)
      : 0;
  const updateBoost =
    updatedAgeDays !== null && updatedAgeDays < 7
      ? 0.08 * Math.max(0, 1 - updatedAgeDays / 7)
      : 0;

  const crossPlatformBonus = isCrossPlatform(entry) ? 0.15 : 0;
  const starsTerm = 0.1 * Math.log10(stars + 1);
  const childProcessPenalty = entry.allowChildProcess ? -0.1 : 0;

  const authorKey = (entry.author ?? "").trim().toLowerCase();
  const sameAuthorCount = authorKey ? (keptAuthors.get(authorKey) ?? 0) : 0;
  const primaryCat = getPrimaryCategory(entry);
  const sameCatCount = keptCategories.get(primaryCat) ?? 0;

  let diversityPenalty = 0;
  if (sameAuthorCount >= config.maxSameAuthor) diversityPenalty -= 0.85;
  if (sameCatCount >= config.maxSamePrimaryCategory) diversityPenalty -= 1.0;
  else if (sameCatCount >= 1) diversityPenalty -= 0.3;

  const total =
    trend +
    historyTerm +
    likeTerm +
    likeRate +
    newcomerBoost +
    updateBoost +
    crossPlatformBonus +
    starsTerm +
    childProcessPenalty +
    diversityPenalty;

  return {
    total: Number(total.toFixed(3)),
    breakdown: {
      trend: Number((trend + historyTerm).toFixed(3)),
      likes: Number((likeTerm + likeRate).toFixed(3)),
      freshness: Number((newcomerBoost + updateBoost).toFixed(3)),
      crossPlatform: crossPlatformBonus,
      stars: Number(starsTerm.toFixed(3)),
      diversityPenalty: Number(diversityPenalty.toFixed(3)),
      childProcessPenalty,
    },
  };
}

export function evaluateCandidateEligibility(entry, historyRecord, nowMs, config) {
  if (entry.archived === true) return { eligible: false, reason: "archived" };
  if (entry.featured) return { eligible: false, reason: "already-featured" };
  if (!entry.icon || !Array.isArray(entry.screenshots) || entry.screenshots.length === 0) {
    return { eligible: false, reason: "missing-media" };
  }

  const unfeaturedDays = daysBetween(historyRecord?.lastUnfeaturedAtMs ?? null, nowMs);
  if (unfeaturedDays !== null && unfeaturedDays < config.cooldownDays) {
    return { eligible: false, reason: `cooldown (${unfeaturedDays.toFixed(1)}d < ${config.cooldownDays}d)` };
  }

  const updatedAgeDays = daysBetween(parseTimestampMs(entry.updatedAt), nowMs);
  const publishedAgeDays = daysBetween(parseTimestampMs(entry.publishedAt), nowMs);
  const freshestActivityDays =
    updatedAgeDays !== null && publishedAgeDays !== null
      ? Math.min(updatedAgeDays, publishedAgeDays)
      : (updatedAgeDays ?? publishedAgeDays);

  if (freshestActivityDays !== null && freshestActivityDays > config.maxStaleDays) {
    return { eligible: false, reason: `stale (${Math.floor(freshestActivityDays)}d)` };
  }

  const downloads7d = entry.downloads7d ?? 0;
  const downloads = entry.downloads ?? 0;
  const likes = entry.likes ?? 0;
  const isRisingNewcomer =
    publishedAgeDays !== null &&
    publishedAgeDays <= config.newcomerWindowDays &&
    downloads >= config.newcomerMinDownloads;

  if (
    downloads7d < config.minDownloads7d &&
    likes < config.minLikes &&
    !isRisingNewcomer
  ) {
    return { eligible: false, reason: "low-traction" };
  }

  return { eligible: true, reason: "ok" };
}

export function planFeaturedRotation({
  entriesMap,
  historyMap,
  nowMs = Date.now(),
  config: rawConfig = {},
}) {
  const config = { ...DEFAULT_ROTATION_CONFIG, ...rawConfig };
  const allEntries = [...entriesMap.values()];

  const currentFeatured = allEntries
    .filter((e) => e.featured && e.archived !== true)
    .sort((a, b) => {
      const ao = a.featuredOrder ?? Number.POSITIVE_INFINITY;
      const bo = b.featuredOrder ?? Number.POSITIVE_INFINITY;
      if (ao !== bo) return ao - bo;
      return a.id.localeCompare(b.id, "en");
    })
    .map((entry, idx) => {
      const order = entry.featuredOrder ?? idx;
      const rec = historyMap.get(entry.id);
      const tenureDays = daysBetween(rec?.lastFeaturedAtMs ?? null, nowMs);
      const isPinned = entry.featuredPinned === true;
      const isAnchor = isPinned || order < config.anchorSlots;
      const minTenureDays = isAnchor ? config.anchorMinTenureDays : config.rollingMinTenureDays;
      const eligibleToGraduate = isPinned
        ? false
        : tenureDays === null
          ? true
          : tenureDays >= minTenureDays;
      return {
        entry,
        order,
        isPinned,
        isAnchor,
        tenureDays,
        minTenureDays,
        eligibleToGraduate,
      };
    });

  // How many empty slots exist if currentFeatured.length < targetSlots
  const openEmptySlots = Math.max(0, config.targetSlots - currentFeatured.length);
  const desiredGraduations = Math.max(0, config.rotateCount - openEmptySlots);

  const graduatePool = currentFeatured
    .filter((item) => item.eligibleToGraduate)
    .sort((a, b) => {
      // Graduate rolling slots before anchor slots unless anchor is substantially older
      const aOverdue = (a.tenureDays ?? 999) - a.minTenureDays;
      const bOverdue = (b.tenureDays ?? 999) - b.minTenureDays;
      if (a.isAnchor !== b.isAnchor) {
        if (!a.isAnchor && bOverdue < 7) return -1;
        if (!b.isAnchor && aOverdue < 7) return 1;
      }
      const aTenure = a.tenureDays ?? 999;
      const bTenure = b.tenureDays ?? 999;
      if (Math.abs(bTenure - aTenure) >= 0.5) return bTenure - aTenure;
      // Tie-break: graduate weaker performers first (fewer 7d downloads, then fewer likes)
      const dl7Delta = (a.entry.downloads7d ?? 0) - (b.entry.downloads7d ?? 0);
      if (dl7Delta !== 0) return dl7Delta;
      const likesDelta = (a.entry.likes ?? 0) - (b.entry.likes ?? 0);
      if (likesDelta !== 0) return likesDelta;
      return a.order - b.order;
    });

  const plannedGraduations = graduatePool.slice(0, desiredGraduations);
  const graduatedIds = new Set(plannedGraduations.map((g) => g.entry.id));
  const keptFeatured = currentFeatured.filter((item) => !graduatedIds.has(item.entry.id));

  // Build available slot indices (prefer exact orders vacated by graduations, then missing 0..targetSlots-1)
  const usedOrders = new Set(keptFeatured.map((k) => k.order));
  const targetSlotIndices = [];
  for (const g of plannedGraduations) {
    targetSlotIndices.push(g.order);
  }
  for (let i = 0; i < config.targetSlots && targetSlotIndices.length < config.rotateCount; i += 1) {
    if (!usedOrders.has(i) && !targetSlotIndices.includes(i)) {
      targetSlotIndices.push(i);
    }
  }
  targetSlotIndices.sort((a, b) => a - b);

  // Filter eligible candidates
  const eligibleCandidates = [];
  const rejectedCandidates = [];
  for (const entry of allEntries) {
    if (entry.featured) continue;
    const verdict = evaluateCandidateEligibility(entry, historyMap.get(entry.id), nowMs, config);
    if (verdict.eligible) {
      eligibleCandidates.push(entry);
    } else {
      rejectedCandidates.push({ id: entry.id, reason: verdict.reason });
    }
  }

  // Greedily pick incoming extensions updating author/category diversity counts after each pick
  const keptAuthors = new Map();
  const keptCategories = new Map();
  const track = (entry) => {
    const authorKey = (entry.author ?? "").trim().toLowerCase();
    if (authorKey) keptAuthors.set(authorKey, (keptAuthors.get(authorKey) ?? 0) + 1);
    const cat = getPrimaryCategory(entry);
    keptCategories.set(cat, (keptCategories.get(cat) ?? 0) + 1);
  };
  for (const k of keptFeatured) track(k.entry);

  const slotsToFill = Math.min(targetSlotIndices.length, eligibleCandidates.length);
  // If we have fewer candidates than graduations, scale back graduations so we don't shrink below targetSlots
  let actualGraduations = plannedGraduations;
  let actualKept = keptFeatured;
  let actualSlotIndices = targetSlotIndices.slice(0, slotsToFill);
  if (eligibleCandidates.length < targetSlotIndices.length) {
    const canGraduate = Math.max(0, eligibleCandidates.length - openEmptySlots);
    actualGraduations = plannedGraduations.slice(0, canGraduate);
    const actualGradIds = new Set(actualGraduations.map((g) => g.entry.id));
    actualKept = currentFeatured.filter((item) => !actualGradIds.has(item.entry.id));
    keptAuthors.clear();
    keptCategories.clear();
    for (const k of actualKept) track(k.entry);
    const used = new Set(actualKept.map((k) => k.order));
    actualSlotIndices = actualGraduations.map((g) => g.order);
    for (
      let i = 0;
      i < config.targetSlots && actualSlotIndices.length < eligibleCandidates.length;
      i += 1
    ) {
      if (!used.has(i) && !actualSlotIndices.includes(i)) actualSlotIndices.push(i);
    }
    actualSlotIndices.sort((a, b) => a - b);
  }

  const remaining = [...eligibleCandidates];
  const incoming = [];

  for (const slotOrder of actualSlotIndices) {
    if (remaining.length === 0) break;
    const scored = remaining
      .map((entry) => ({
        entry,
        score: scoreRotationCandidate(entry, { nowMs, keptAuthors, keptCategories, config }),
      }))
      .sort((a, b) => {
        if (b.score.total !== a.score.total) return b.score.total - a.score.total;
        const dlDelta = (b.entry.downloads7d ?? 0) - (a.entry.downloads7d ?? 0);
        if (dlDelta !== 0) return dlDelta;
        return a.entry.id.localeCompare(b.entry.id, "en");
      });

    const chosen = scored[0];
    incoming.push({
      entry: chosen.entry,
      order: slotOrder,
      score: chosen.score,
    });
    track(chosen.entry);
    const idx = remaining.findIndex((e) => e.id === chosen.entry.id);
    if (idx >= 0) remaining.splice(idx, 1);
  }

  // Score runner-ups for human reviewer convenience
  const runnerUps = remaining
    .map((entry) => ({
      entry,
      score: scoreRotationCandidate(entry, { nowMs, keptAuthors, keptCategories, config }),
    }))
    .sort((a, b) => {
      if (b.score.total !== a.score.total) return b.score.total - a.score.total;
      return (b.entry.downloads7d ?? 0) - (a.entry.downloads7d ?? 0);
    })
    .slice(0, config.runnerUpLimit);

  const nextFeatured = [
    ...actualKept.map((k) => ({
      entry: k.entry,
      order: k.order,
      status: k.isPinned ? "pinned" : "kept",
      tenureDays: k.tenureDays,
    })),
    ...incoming.map((inc) => ({ entry: inc.entry, order: inc.order, status: "new", score: inc.score })),
  ].sort((a, b) => a.order - b.order);

  return {
    changed: actualGraduations.length > 0 || incoming.length > 0,
    graduated: actualGraduations,
    incoming,
    kept: actualKept,
    nextFeatured,
    runnerUps,
    rejectedCount: rejectedCandidates.length,
    config,
  };
}

export function applyFeaturedPlan(sourcesMap, plan) {
  const touchedFiles = [];

  for (const grad of plan.graduated) {
    const src = sourcesMap.get(grad.entry.id);
    if (!src) continue;
    const { _file, _fullPath, featured: _f, featuredOrder: _fo, ...clean } = src;
    fs.writeFileSync(_fullPath, `${JSON.stringify(clean, null, 2)}\n`, "utf8");
    touchedFiles.push(_file);
  }

  for (const inc of plan.incoming) {
    const src = sourcesMap.get(inc.entry.id);
    if (!src) continue;
    const { _file, _fullPath, featured: _f, featuredOrder: _fo, ...clean } = src;
    const updated = {
      ...clean,
      featured: true,
      featuredOrder: inc.order,
    };
    fs.writeFileSync(_fullPath, `${JSON.stringify(updated, null, 2)}\n`, "utf8");
    touchedFiles.push(_file);
  }

  return touchedFiles.sort();
}

function formatTargets(entry) {
  const targets = Array.isArray(entry.targets) ? entry.targets : [];
  if (entry.categories?.includes("appearance")) {
    const hasDesktop = Boolean(entry.apis?.desktop);
    const hasWeb = Boolean(entry.apis?.web);
    if (hasDesktop && hasWeb) return "Desktop + Web";
    if (hasWeb) return "Web";
    if (hasDesktop) return "Desktop";
  }
  if (targets.includes("desktop") && targets.includes("web")) return "Desktop + Web";
  if (targets.includes("web")) return "Web";
  if (targets.includes("desktop")) return "Desktop";
  return "-";
}

function formatPermissionBadge(entry) {
  if (entry.allowChildProcess) return "⚠️ `backend` + `allowChildProcess`";
  if (entry.apis?.backend) return "`backend`";
  return "纯前端";
}

function formatCategory(entry) {
  const primary = getPrimaryCategory(entry);
  return CATEGORY_LABELS_ZH[primary] ? `${CATEGORY_LABELS_ZH[primary]} (\`${primary}\`)` : `\`${primary}\``;
}

function formatName(entry) {
  const zh = entry.name?.["zh-CN"];
  const en = entry.name?.en;
  if (zh && en && zh !== en) return `**${zh}** (${en}) · \`${entry.id}\``;
  return `**${zh || en || entry.id}** · \`${entry.id}\``;
}

function formatTenure(days) {
  if (days === null || days === undefined) return "未知";
  return `${days.toFixed(1)} 天`;
}

export function renderRotationPrTitle(plan) {
  const outIds = plan.graduated.map((g) => g.entry.id).join(", ");
  const inIds = plan.incoming.map((i) => i.entry.id).join(", ");
  if (outIds && inIds) return `chore(featured): rotate ${outIds} -> ${inIds}`;
  if (inIds) return `chore(featured): add ${inIds} to featured`;
  return `chore(featured): update featured extensions`;
}

export function renderRotationPrBody(plan, { nowIso = new Date().toISOString(), statsSource = "live" } = {}) {
  const lines = [];
  lines.push("## 精选推荐定期轮换提案 / Scheduled Featured Rotation");
  lines.push("");
  lines.push(
    `> 生成时间：\`${nowIso.slice(0, 16).replace("T", " ")} UTC\` · 数据源：\`${statsSource}\` · 规则：共 ${plan.config.targetSlots} 位（前 ${plan.config.anchorSlots} 位压舱石 ≥ ${plan.config.anchorMinTenureDays} 天，后 ${plan.config.targetSlots - plan.config.anchorSlots} 位滚动位 ≥ ${plan.config.rollingMinTenureDays} 天，退场后冷却 ${plan.config.cooldownDays} 天）`,
  );
  lines.push("");

  lines.push("### 本次变动（退场 → 新入选）");
  lines.push("");
  lines.push("| 动作 | 插件 | 作者 | 端支持 | 主分类 | 近 7 天 / 总装机 / 点赞 | 权限 | 说明 |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");

  for (const g of plan.graduated) {
    const e = g.entry;
    lines.push(
      `| 🎓 毕业退场 (#${g.order}) | ${formatName(e)} | \`${e.author}\` | ${formatTargets(e)} | ${formatCategory(e)} | ${e.downloads7d ?? 0} / ${e.downloads ?? 0} / ${e.likes ?? 0} | ${formatPermissionBadge(e)} | 已在榜 ${formatTenure(g.tenureDays)}（自然排名继续留榜） |`,
    );
  }

  for (const inc of plan.incoming) {
    const e = inc.entry;
    lines.push(
      `| ✨ 新入选 (#${inc.order}) | [${e.name?.["zh-CN"] || e.id}](${e.repository}) · \`${e.id}\` | \`${e.author}\` | ${formatTargets(e)} | ${formatCategory(e)} | **${e.downloads7d ?? 0}** / ${e.downloads ?? 0} / **${e.likes ?? 0}** | ${formatPermissionBadge(e)} | 得分 \`${inc.score.total}\`（趋势 ${inc.score.breakdown.trend} + 点赞 ${inc.score.breakdown.likes} + 新鲜 ${inc.score.breakdown.freshness}） |`,
    );
  }
  lines.push("");

  if (plan.incoming.length > 0) {
    lines.push("### 新入选预览（10 秒扫图确认）");
    lines.push("");
    for (const inc of plan.incoming) {
      const e = inc.entry;
      const shot = e.screenshots?.[0];
      lines.push(`#### #${inc.order} ${formatName(e)} — \`v${e.version}\``);
      lines.push("");
      lines.push(`> ${e.description?.["zh-CN"] || e.description?.en || ""}`);
      lines.push("");
      if (shot) {
        lines.push(`<img src="${shot}" alt="${e.id} preview" width="460" />`);
        lines.push("");
      }
    }
  }

  lines.push("### 合并后的 6 位精选顺序");
  lines.push("");
  lines.push("| 顺位 | 状态 | 插件 | 作者 | 主分类 | 近 7 天 / 点赞 |");
  lines.push("| --- | --- | --- | --- | --- | --- |");
  for (const item of plan.nextFeatured) {
    const e = item.entry;
    const badge =
      item.status === "new"
        ? "✨ 新入选"
        : item.status === "pinned"
          ? "🔒 常驻"
          : `📌 保留（${formatTenure(item.tenureDays)}）`;
    lines.push(
      `| #${item.order} | ${badge} | ${formatName(e)} | \`${e.author}\` | ${formatCategory(e)} | ${e.downloads7d ?? 0} / ${e.likes ?? 0} |`,
    );
  }
  lines.push("");

  if (plan.runnerUps.length > 0) {
    lines.push("<details>");
    lines.push("<summary>备选候选池 Top 5（如想手动替换可参考）</summary>");
    lines.push("");
    lines.push("| 排名 | 插件 | 作者 | 端支持 | 主分类 | 近 7 天 / 总装机 / 点赞 | 权限 | 得分 |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
    plan.runnerUps.forEach((cand, idx) => {
      const e = cand.entry;
      lines.push(
        `| ${idx + 1} | [${e.name?.["zh-CN"] || e.id}](${e.repository}) · \`${e.id}\` | \`${e.author}\` | ${formatTargets(e)} | ${formatCategory(e)} | ${e.downloads7d ?? 0} / ${e.downloads ?? 0} / ${e.likes ?? 0} | ${formatPermissionBadge(e)} | \`${cand.score.total}\` |`,
      );
    });
    lines.push("");
    lines.push("</details>");
    lines.push("");
  }

  lines.push("---");
  lines.push("满意直接点 **Squash and merge** 即可，合并后 `registry-sync.yml` 会自动重建 `catalog.v2.json` 并刷新 jsDelivr 缓存；若本期暂不轮换直接关闭本 PR 即可。");

  return `${lines.join("\n")}\n`;
}

function parseCliArgs(argv) {
  const args = {
    apply: false,
    dryRun: false,
    repoDir: process.cwd(),
    statsUrl: process.env.STATS_URL || "",
    prBodyOut: "",
    githubOutput: process.env.GITHUB_OUTPUT || "",
    config: {},
  };

  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = () => argv[++i];
    if (flag === "--apply") args.apply = true;
    else if (flag === "--dry-run") args.dryRun = true;
    else if (flag === "--repo-dir") args.repoDir = next();
    else if (flag === "--stats-url") args.statsUrl = next();
    else if (flag === "--pr-body-out") args.prBodyOut = next();
    else if (flag === "--slots") args.config.targetSlots = Number(next());
    else if (flag === "--rotate") args.config.rotateCount = Number(next());
    else if (flag === "--min-tenure-days") args.config.rollingMinTenureDays = Number(next());
    else if (flag === "--anchor-tenure-days") args.config.anchorMinTenureDays = Number(next());
    else if (flag === "--cooldown-days") args.config.cooldownDays = Number(next());
    else if (flag === "--max-stale-days") args.config.maxStaleDays = Number(next());
  }

  // Strip NaN numeric overrides
  for (const [key, val] of Object.entries(args.config)) {
    if (!Number.isFinite(val)) delete args.config[key];
  }
  return args;
}

async function fetchStats(statsUrl) {
  if (!statsUrl) return { stats: null, source: "catalog-snapshot" };
  const url = `${statsUrl.replace(/\/+$/u, "")}/stats.json`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return { stats: data, source: url };
  } catch (err) {
    console.warn(`[featured-rotation] Warning: failed to fetch ${url} (${err?.message || err}); falling back to catalog.v2.json`);
    return { stats: null, source: "catalog-snapshot-fallback" };
  }
}

function appendGithubOutput(outputPath, entries) {
  if (!outputPath) return;
  const lines = Object.entries(entries).map(([k, v]) => `${k}=${String(v).replace(/[\r\n]+/gu, " ")}`);
  fs.appendFileSync(outputPath, `${lines.join("\n")}\n`, "utf8");
}

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  const catalogPath = path.join(cli.repoDir, "catalog.v2.json");
  const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
  const sourcesMap = loadSources(cli.repoDir);
  const { stats, source: statsSource } = await fetchStats(cli.statsUrl);
  const entriesMap = mergeCatalogAndStats(catalog, stats, sourcesMap);
  const historyMap = loadFeaturedHistory(cli.repoDir);

  const nowMs = Date.now();
  const plan = planFeaturedRotation({
    entriesMap,
    historyMap,
    nowMs,
    config: cli.config,
  });

  if (!plan.changed) {
    console.log("[featured-rotation] No eligible featured rotation at this time.");
    for (const item of plan.kept) {
      console.log(
        `  kept #${item.order} ${item.entry.id} (tenure=${formatTenure(item.tenureDays)}, min=${item.minTenureDays}d)`,
      );
    }
    appendGithubOutput(cli.githubOutput, {
      changed: "false",
      pr_title: "",
      touched_files: "",
    });
    return;
  }

  const prTitle = renderRotationPrTitle(plan);
  const prBody = renderRotationPrBody(plan, {
    nowIso: new Date(nowMs).toISOString(),
    statsSource,
  });

  let touchedFiles = [];
  if (cli.apply && !cli.dryRun) {
    touchedFiles = applyFeaturedPlan(sourcesMap, plan);
  } else {
    touchedFiles = [
      ...plan.graduated.map((g) => sourcesMap.get(g.entry.id)?._file).filter(Boolean),
      ...plan.incoming.map((i) => sourcesMap.get(i.entry.id)?._file).filter(Boolean),
    ].sort();
  }

  if (cli.prBodyOut) {
    fs.writeFileSync(cli.prBodyOut, prBody, "utf8");
  }

  console.log(`[featured-rotation] Proposed title: ${prTitle}`);
  console.log(`[featured-rotation] Touched files: ${touchedFiles.join(", ")}`);
  if (cli.dryRun || !cli.apply) {
    console.log("\n" + prBody);
  }

  appendGithubOutput(cli.githubOutput, {
    changed: "true",
    pr_title: prTitle,
    touched_files: touchedFiles.join(" "),
  });
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
