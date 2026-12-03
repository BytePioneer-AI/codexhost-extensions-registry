import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  applySourceCuration,
  extractChangelogFromReleases,
  extractFallbackChangelogFromFiles,
  loadSources,
  normalizeChangelogNotes,
  resolveCatalogImageUrl,
} from "./validate-and-build-catalog.mjs";

test("normalizeChangelogNotes normalizes line endings, collapses blank lines, and truncates cleanly", () => {
  assert.equal(normalizeChangelogNotes("   \r\n  "), undefined);
  assert.equal(normalizeChangelogNotes("line 1\r\n\r\n\r\n\r\nline 2\r\n"), "line 1\n\nline 2");
  const longText = `${"a".repeat(3800)}\n${"b".repeat(500)}`;
  const truncated = normalizeChangelogNotes(longText, 4000);
  assert.ok(truncated && truncated.length <= 4000);
  assert.ok(truncated.endsWith("…"));
  assert.equal(truncated, `${"a".repeat(3800)}…`);
});

test("extractChangelogFromReleases skips drafts/prereleases/empty bodies, deduplicates, and caps at 5", () => {
  const releases = [
    {
      id: 10,
      tag_name: "v0.3.0-beta.1",
      draft: false,
      prerelease: true,
      published_at: "2026-11-28T10:00:00Z",
      body: "Beta notes",
      html_url: "https://github.com/owner/repo/releases/tag/v0.3.0-beta.1",
    },
    {
      id: 9,
      tag_name: "v0.2.0",
      draft: false,
      prerelease: false,
      published_at: "2026-11-28T08:00:00Z",
      body: "- Added handoff links",
      html_url: "https://github.com/owner/repo/releases/tag/v0.2.0",
    },
    {
      id: 8,
      tag_name: "v0.1.9",
      draft: false,
      prerelease: false,
      published_at: "2026-11-27T08:00:00Z",
      body: "   ",
      html_url: "https://github.com/owner/repo/releases/tag/v0.1.9",
    },
    ...Array.from({ length: 6 }, (_, i) => ({
      id: 7 - i,
      tag_name: `v0.1.${5 - i}`,
      draft: false,
      prerelease: false,
      published_at: `2026-11-2${5 - i}T00:00:00Z`,
      body: `Release 0.1.${5 - i}`,
      html_url: `https://github.com/owner/repo/releases/tag/v0.1.${5 - i}`,
    })),
  ];

  const entries = extractChangelogFromReleases(releases, {
    selectedReleaseId: 9,
    manifestVersion: "0.2.0",
  });
  assert.equal(entries.length, 5);
  assert.deepEqual(entries[0], {
    version: "0.2.0",
    publishedAt: "2026-11-28T08:00:00Z",
    notes: "- Added handoff links",
    url: "https://github.com/owner/repo/releases/tag/v0.2.0",
  });
  assert.deepEqual(
    entries.map((entry) => entry.version),
    ["0.2.0", "0.1.5", "0.1.4", "0.1.3", "0.1.2"],
  );
});

test("extractFallbackChangelogFromFiles reads root CHANGELOG.md when no release notes exist", () => {
  const files = new Map([
    ["manifest.json", Buffer.from("{}")],
    ["nested/CHANGELOG.md", Buffer.from("ignored nested")],
    ["CHANGELOG.md", Buffer.from("## 0.1.1\n\n- Initial commit release\n")],
  ]);
  assert.deepEqual(
    extractFallbackChangelogFromFiles(files, {
      manifestVersion: "0.1.1",
      publishedAt: "2026-11-20T00:00:00Z",
    }),
    [
      {
        version: "0.1.1",
        publishedAt: "2026-11-20T00:00:00Z",
        notes: "## 0.1.1\n\n- Initial commit release",
      },
    ],
  );
});

test("resolveCatalogImageUrl prefers matching Release asset, falls back to pinned commit raw URL, and treats missing standalone assets as optional", async () => {
  const bytes = Buffer.from("89504e470d0a1a0a0001", "hex");
  const baseArgs = {
    bytes,
    path: "icon.png",
    maxBytes: 1024,
    label: "Icon",
    owner: "TimYuhong",
    repo: "codexhost-theme-background",
  };

  // 1. Standalone Release asset attached and matching
  const assetUrl = "https://github.com/TimYuhong/codexhost-theme-background/releases/download/v1.1.5/icon.png";
  assert.equal(
    await resolveCatalogImageUrl({
      ...baseArgs,
      release: { tag_name: "v1.1.5", assets: [{ name: "icon.png", browser_download_url: assetUrl }] },
      downloadBytes: async (url) => {
        assert.equal(url, assetUrl);
        return bytes;
      },
    }),
    assetUrl,
  );

  // 2. Standalone Release asset omitted, but identical file exists at the Release's pinned commit
  const commitSha = "671c45dc01ee87543451c79858bc24b0c0b01a7a";
  const rawUrl = `https://raw.githubusercontent.com/TimYuhong/codexhost-theme-background/${commitSha}/icon.png`;
  assert.equal(
    await resolveCatalogImageUrl({
      ...baseArgs,
      release: { tag_name: "v1.1.5", assets: [{ name: "theme-background-1.1.5.zip", browser_download_url: "https://github.com/TimYuhong/codexhost-theme-background/releases/download/v1.1.5/theme-background-1.1.5.zip" }] },
      resolveReleaseCommitSha: async () => commitSha,
      downloadBytes: async (url, _limit, opts) => {
        assert.equal(url, rawUrl);
        assert.equal(opts?.missingOk, true);
        return bytes;
      },
    }),
    rawUrl,
  );

  // 3. Standalone Release asset omitted and not present in repo tree -> optional (undefined)
  assert.equal(
    await resolveCatalogImageUrl({
      ...baseArgs,
      release: { tag_name: "v1.1.5", assets: [] },
      resolveReleaseCommitSha: async () => commitSha,
      downloadBytes: async () => undefined,
    }),
    undefined,
  );

  // 4. Standalone Release asset attached but differs from ZIP -> still fails
  await assert.rejects(
    resolveCatalogImageUrl({
      ...baseArgs,
      release: { tag_name: "v1.1.5", assets: [{ name: "icon.png", browser_download_url: assetUrl }] },
      downloadBytes: async () => Buffer.from("different"),
    }),
    /Published icon differs from ZIP/,
  );
});

test("loadSources validates featured metadata and applySourceCuration projects or clears it on v2 entries", async () => {
  const dir = await mkdtemp(join(tmpdir(), "codexhost-registry-featured-"));
  try {
    await writeFile(
      join(dir, "sample-ext.json"),
      JSON.stringify({
        id: "sample-ext",
        repository: "https://github.com/owner/sample-ext",
        trustTier: "community",
        featured: true,
        featuredOrder: 1,
      }),
    );
    const loaded = await loadSources(dir);
    assert.deepEqual(loaded, [
      {
        id: "sample-ext",
        repository: "https://github.com/owner/sample-ext",
        trustTier: "community",
        featured: true,
        featuredOrder: 1,
      },
    ]);

    await writeFile(
      join(dir, "bad-order.json"),
      JSON.stringify({
        id: "bad-order",
        repository: "https://github.com/owner/bad-order",
        featured: true,
        featuredOrder: -1,
      }),
    );
    await assert.rejects(() => loadSources(dir), /bad-order\.json/u);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  const promoted = applySourceCuration(
    { id: "sample", version: "1.0.0" },
    { featured: true, featuredOrder: 2 },
  );
  assert.deepEqual(promoted, { id: "sample", version: "1.0.0", featured: true, featuredOrder: 2 });

  const demoted = applySourceCuration(promoted, {});
  assert.deepEqual(demoted, { id: "sample", version: "1.0.0" });
  assert.equal("featured" in demoted, false);
  assert.equal("featuredOrder" in demoted, false);
});
