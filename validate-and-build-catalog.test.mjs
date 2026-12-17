import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  applySourceCuration,
  buildCatalog,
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

test("loadSources validates deprecation metadata, rejects featured+deprecated and self-replacement, and applySourceCuration syncs deprecation", async () => {
  const dir = await mkdtemp(join(tmpdir(), "codexhost-registry-deprecation-"));
  try {
    await writeFile(
      join(dir, "legacy-ext.json"),
      JSON.stringify({
        id: "legacy-ext",
        repository: "https://github.com/owner/legacy-ext",
        trustTier: "community",
        deprecation: {
          replacedBy: "core",
          reason: {
            en: "Built into CodexHost.",
            "zh-CN": "已内置于 CodexHost。",
          },
          since: "2026-12-17",
        },
      }),
    );
    const loaded = await loadSources(dir);
    assert.deepEqual(loaded[0]?.deprecation, {
      replacedBy: "core",
      reason: {
        en: "Built into CodexHost.",
        "zh-CN": "已内置于 CodexHost。",
      },
      since: "2026-12-17",
    });

    await writeFile(
      join(dir, "bad-featured.json"),
      JSON.stringify({
        id: "bad-featured",
        repository: "https://github.com/owner/bad-featured",
        featured: true,
        deprecation: { replacedBy: "core" },
      }),
    );
    await assert.rejects(() => loadSources(dir), /Deprecated extensions cannot be featured/u);
    await rm(join(dir, "bad-featured.json"));

    await writeFile(
      join(dir, "bad-self.json"),
      JSON.stringify({
        id: "bad-self",
        repository: "https://github.com/owner/bad-self",
        deprecation: { replacedBy: "bad-self" },
      }),
    );
    await assert.rejects(() => loadSources(dir), /cannot be replacedBy itself/u);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  const archived = applySourceCuration(
    { id: "sample", version: "1.0.0", featured: true, featuredOrder: 0 },
    {
      featured: true,
      featuredOrder: 0,
      deprecation: { replacedBy: "core", reason: { en: "Native now" } },
    },
  );
  assert.equal("featured" in archived, false);
  assert.equal("featuredOrder" in archived, false);
  assert.deepEqual(archived.deprecation, { replacedBy: "core", reason: { en: "Native now" } });

  const restored = applySourceCuration(archived, {});
  assert.equal("deprecation" in restored, false);
});

test("buildCatalog freezes deprecated snapshots when previousV2 exists, updates deprecation metadata, and validates missing snapshots or targets", async () => {
  const { mkdir, readFile } = await import("node:fs/promises");
  const { pathToFileURL } = await import("node:url");
  const dir = await mkdtemp(join(tmpdir(), "codexhost-registry-freeze-"));
  try {
    const sourcesDir = join(dir, "sources");
    await mkdir(sourcesDir, { recursive: true });
    await writeFile(
      join(sourcesDir, "old-ext.json"),
      JSON.stringify({
        id: "old-ext",
        repository: "https://github.com/owner/old-ext",
        trustTier: "community",
        deprecation: {
          replacedBy: "new-ext",
          reason: { en: "Use new-ext instead.", "zh-CN": "请改用 new-ext。" },
          since: "2026-12-17",
        },
      }),
    );
    await writeFile(
      join(sourcesDir, "new-ext.json"),
      JSON.stringify({
        id: "new-ext",
        repository: "https://github.com/owner/new-ext",
        trustTier: "community",
      }),
    );

    const frozenV2 = {
      id: "old-ext",
      version: "1.2.0",
      name: { en: "Old Ext", "zh-CN": "旧插件" },
      description: { en: "Old desc", "zh-CN": "旧描述" },
      author: "author-old",
      repository: "https://github.com/owner/old-ext",
      trustTier: "community",
      downloadUrl: "https://github.com/owner/old-ext/releases/download/v1.2.0/old-ext.zip",
      sha256: "b".repeat(64),
      format: "codexhost",
      targets: ["desktop", "web"],
      apis: { page: 1 },
      featured: true,
      featuredOrder: 1,
    };
    await writeFile(
      join(dir, "catalog.v2.json"),
      JSON.stringify({
        schemaVersion: 2,
        generatedAt: "2026-12-01T00:00:00.000Z",
        extensions: [frozenV2],
      }),
    );

    const validatedIds = [];
    const result = await buildCatalog({
      directory: pathToFileURL(`${dir}/`),
      sourcesPath: pathToFileURL(`${sourcesDir}/`),
      validateSourceImpl: async (source) => {
        validatedIds.push(source.id);
        return {
          v1Entry: undefined,
          v2Entry: {
            id: source.id,
            version: "2.0.0",
            name: { en: "New Ext", "zh-CN": "新插件" },
            description: { en: "New desc", "zh-CN": "新描述" },
            author: "author-new",
            repository: source.repository,
            trustTier: "community",
            downloadUrl: "https://github.com/owner/new-ext/releases/download/v2.0.0/new-ext.zip",
            sha256: "c".repeat(64),
            format: "codexhost",
            targets: ["desktop", "web"],
            apis: { page: 1 },
          },
          exemptedChildProcessFiles: [],
        };
      },
    });

    assert.equal(result.failed, false);
    assert.deepEqual(validatedIds, ["new-ext"]);
    assert.match(result.markdown, /FROZEN — old-ext 1\.2\.0/u);

    const writtenV2 = JSON.parse(await readFile(join(dir, "catalog.v2.json"), "utf8"));
    const oldEntry = writtenV2.extensions.find((e) => e.id === "old-ext");
    assert.equal(oldEntry.version, "1.2.0");
    assert.equal(oldEntry.featured, undefined);
    assert.deepEqual(oldEntry.deprecation, {
      replacedBy: "new-ext",
      reason: { en: "Use new-ext instead.", "zh-CN": "请改用 new-ext。" },
      since: "2026-12-17",
    });

    // When no snapshot exists for a newly deprecated extension, validateSourceImpl runs.
    await writeFile(
      join(sourcesDir, "brand-new-deprecated.json"),
      JSON.stringify({
        id: "brand-new-deprecated",
        repository: "https://github.com/owner/brand-new-deprecated",
        deprecation: { replacedBy: "core" },
      }),
    );
    const validatedOnCheck = [];
    const checkResult = await buildCatalog({
      directory: pathToFileURL(`${dir}/`),
      sourcesPath: pathToFileURL(`${sourcesDir}/`),
      checkOnly: true,
      validateSourceImpl: async (source) => {
        validatedOnCheck.push(source.id);
        return {
          v1Entry: undefined,
          v2Entry: {
            id: source.id,
            version: "0.1.0",
            name: { en: source.id, "zh-CN": source.id },
            description: { en: "Desc", "zh-CN": "描述" },
            author: "author",
            repository: source.repository,
            trustTier: "community",
            downloadUrl: `https://github.com/owner/${source.id}/releases/download/v0.1.0/${source.id}.zip`,
            sha256: "d".repeat(64),
            format: "codexhost",
            targets: ["web"],
            apis: { web: 1 },
          },
          exemptedChildProcessFiles: [],
        };
      },
    });
    assert.equal(checkResult.failed, false);
    assert.deepEqual(validatedOnCheck, ["brand-new-deprecated", "new-ext"]);

    // Invalid replacedBy target fails validation.
    await writeFile(
      join(sourcesDir, "brand-new-deprecated.json"),
      JSON.stringify({
        id: "brand-new-deprecated",
        repository: "https://github.com/owner/brand-new-deprecated",
        deprecation: { replacedBy: "missing-target" },
      }),
    );
    const badTarget = await buildCatalog({
      directory: pathToFileURL(`${dir}/`),
      sourcesPath: pathToFileURL(`${sourcesDir}/`),
      checkOnly: true,
      validateSourceImpl: async (source) => {
        if (source.id === "brand-new-deprecated") {
          throw new Error("should not fetch invalid replacedBy");
        }
        return {
          v1Entry: undefined,
          v2Entry: {
            id: source.id,
            version: "2.0.0",
            name: { en: "New Ext", "zh-CN": "新插件" },
            description: { en: "New desc", "zh-CN": "新描述" },
            author: "author-new",
            repository: source.repository,
            trustTier: "community",
            downloadUrl: `https://github.com/owner/${source.id}/releases/download/v2.0.0/${source.id}.zip`,
            sha256: "c".repeat(64),
            format: "codexhost",
            targets: ["desktop", "web"],
            apis: { page: 1 },
          },
          exemptedChildProcessFiles: [],
        };
      },
    });
    assert.equal(badTarget.failed, true);
    assert.match(badTarget.markdown, /missing-target/u);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
