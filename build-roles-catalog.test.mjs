import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  MAX_CATALOG_AVATAR_BYTES,
  buildRolesCatalog,
  parseRoleMarkdown,
  roleCatalogDocumentSchema,
  serializeRolesCatalog,
} from "./build-roles-catalog.mjs";

const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const JPEG_HEADER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const WEBP_HEADER = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

const VALID_ROLE_MD = `---
slug: sample-role
name:
  en: "Sample Role"
  zh-CN: "示例角色"
description:
  en: "A concise English description."
  zh-CN: "一句简洁的中文描述。"
avatar: builtin:idea-otter
accentColor: amber
author: contributor
authorUrl: https://github.com/example
sourceUrl: https://github.com/example/sample-role
license: MIT
updatedAt: "2026-12-02T12:00:00.000Z"
---

# Sample Role

Follow these instructions carefully.
`;

test("parseRoleMarkdown parses frontmatter, quotes, booleans, and preserves body verbatim", () => {
  const parsed = parseRoleMarkdown(VALID_ROLE_MD, "roles/sample-role.md");
  assert.deepEqual(parsed.frontmatter, {
    slug: "sample-role",
    name: { en: "Sample Role", "zh-CN": "示例角色" },
    description: {
      en: "A concise English description.",
      "zh-CN": "一句简洁的中文描述。",
    },
    avatar: "builtin:idea-otter",
    accentColor: "amber",
    author: "contributor",
    authorUrl: "https://github.com/example",
    sourceUrl: "https://github.com/example/sample-role",
    license: "MIT",
    updatedAt: "2026-12-02T12:00:00.000Z",
  });
  assert.equal(parsed.instructions, "# Sample Role\n\nFollow these instructions carefully.");
});

test("buildRolesCatalog sorts official roles first in canonical order and derives deterministic generatedAt", async () => {
  const dir = await mkdtemp(join(tmpdir(), "roles-catalog-test-"));
  try {
    await writeFile(
      join(dir, "zeta-community.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: zeta-community").replace(
        "2026-12-02T12:00:00.000Z",
        "2026-12-02T16:30:00.000Z",
      ),
    );
    await writeFile(
      join(dir, "alpha-community.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: alpha-community"),
    );
    await writeFile(
      join(dir, "reviewer.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: reviewer").replace(
        "license: MIT",
        "license: Apache-2.0\nofficial: true",
      ),
    );
    await writeFile(
      join(dir, "lead.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: lead").replace(
        "license: MIT",
        "license: MIT\nofficial: true",
      ),
    );

    const catalog = await buildRolesCatalog(dir);
    assert.deepEqual(
      catalog.roles.map((role) => role.slug),
      ["lead", "reviewer", "alpha-community", "zeta-community"],
    );
    assert.equal(catalog.generatedAt, "2026-12-02T16:30:00.000Z");
    assert.deepEqual(roleCatalogDocumentSchema.parse(catalog), catalog);
    assert.ok(serializeRolesCatalog(catalog).endsWith("\n"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("buildRolesCatalog rejects missing bilingual copy, mismatched slug, non-https URL, and invalid avatar", async () => {
  const dir = await mkdtemp(join(tmpdir(), "roles-catalog-invalid-"));
  try {
    // Missing zh-CN name
    await writeFile(
      join(dir, "bad.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: bad").replace('  zh-CN: "示例角色"\n', ""),
    );
    await assert.rejects(buildRolesCatalog(dir), /invalid frontmatter/u);

    // Mismatched slug
    await writeFile(join(dir, "bad.md"), VALID_ROLE_MD);
    await assert.rejects(buildRolesCatalog(dir), /does not match filename slug/u);

    // Non-https URL
    await writeFile(
      join(dir, "bad.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: bad").replace(
        "https://github.com/example",
        "http://github.com/example",
      ),
    );
    await assert.rejects(buildRolesCatalog(dir), /https:\/\//u);

    // Invalid avatar
    await writeFile(
      join(dir, "bad.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: bad").replace(
        "builtin:idea-otter",
        "custom:foo.png",
      ),
    );
    await assert.rejects(buildRolesCatalog(dir), /invalid frontmatter/u);

    // Invalid recommendedHarnessId (empty, whitespace-only, non-string)
    for (const invalidValue of ['""', '"   "', "true"]) {
      await writeFile(
        join(dir, "bad.md"),
        VALID_ROLE_MD.replace("slug: sample-role", "slug: bad").replace(
          "accentColor: amber",
          `accentColor: amber\nrecommendedHarnessId: ${invalidValue}`,
        ),
      );
      await assert.rejects(buildRolesCatalog(dir), /invalid frontmatter/u);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("buildRolesCatalog preserves valid recommendedHarnessId and omits it when absent", async () => {
  const dir = await mkdtemp(join(tmpdir(), "roles-catalog-harness-"));
  try {
    await writeFile(
      join(dir, "with-harness.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: with-harness").replace(
        "accentColor: amber",
        "accentColor: amber\nrecommendedHarnessId: claude-code",
      ),
    );
    await writeFile(
      join(dir, "without-harness.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: without-harness"),
    );

    const catalog = await buildRolesCatalog(dir);
    const withHarness = catalog.roles.find((role) => role.slug === "with-harness");
    const withoutHarness = catalog.roles.find((role) => role.slug === "without-harness");

    assert.equal(withHarness?.recommendedHarnessId, "claude-code");
    assert.ok(withoutHarness !== undefined);
    assert.equal(Object.hasOwn(withoutHarness, "recommendedHarnessId"), false);
    assert.deepEqual(roleCatalogDocumentSchema.parse(catalog), catalog);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("buildRolesCatalog supports valid catalog:<filename> custom avatars (PNG, JPEG, WebP)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "roles-catalog-custom-avatar-"));
  try {
    const assetsDir = join(dir, "assets");
    await mkdir(assetsDir, { recursive: true });
    await writeFile(join(assetsDir, "custom-png.png"), PNG_HEADER);
    await writeFile(join(assetsDir, "custom_jpg.jpg"), JPEG_HEADER);
    await writeFile(join(assetsDir, "custom-webp.webp"), WEBP_HEADER);

    await writeFile(
      join(dir, "png-role.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: png-role").replace(
        "builtin:idea-otter",
        "catalog:custom-png.png",
      ),
    );
    await writeFile(
      join(dir, "jpg-role.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: jpg-role").replace(
        "builtin:idea-otter",
        "catalog:custom_jpg.jpg",
      ),
    );
    await writeFile(
      join(dir, "webp-role.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: webp-role").replace(
        "builtin:idea-otter",
        "catalog:custom-webp.webp",
      ),
    );

    const catalog = await buildRolesCatalog(dir);
    assert.deepEqual(
      catalog.roles.map((role) => [role.slug, role.avatar]),
      [
        ["jpg-role", "catalog:custom_jpg.jpg"],
        ["png-role", "catalog:custom-png.png"],
        ["webp-role", "catalog:custom-webp.webp"],
      ],
    );
    assert.deepEqual(roleCatalogDocumentSchema.parse(catalog), catalog);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("buildRolesCatalog rejects invalid, missing, traversal, mismatched, and oversized catalog avatars", async () => {
  const dir = await mkdtemp(join(tmpdir(), "roles-catalog-custom-avatar-invalid-"));
  try {
    const assetsDir = join(dir, "assets");
    await mkdir(assetsDir, { recursive: true });

    // Missing roles/assets/<file>
    await writeFile(
      join(dir, "bad.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: bad").replace(
        "builtin:idea-otter",
        "catalog:missing.png",
      ),
    );
    await assert.rejects(buildRolesCatalog(dir), /missing custom avatar asset/u);

    // Path traversal
    for (const traversal of ["catalog:../secret.png", "catalog:nested/avatar.png", "catalog:bad.gif"]) {
      await writeFile(
        join(dir, "bad.md"),
        VALID_ROLE_MD.replace("slug: sample-role", "slug: bad").replace(
          "builtin:idea-otter",
          traversal,
        ),
      );
      await assert.rejects(buildRolesCatalog(dir), /invalid frontmatter/u);
    }

    // Empty file
    await writeFile(join(assetsDir, "empty.png"), Buffer.alloc(0));
    await writeFile(
      join(dir, "bad.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: bad").replace(
        "builtin:idea-otter",
        "catalog:empty.png",
      ),
    );
    await assert.rejects(buildRolesCatalog(dir), /must not be empty/u);

    // Bad magic bytes
    await writeFile(join(assetsDir, "corrupt.png"), Buffer.from("not an image at all"));
    await writeFile(
      join(dir, "bad.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: bad").replace(
        "builtin:idea-otter",
        "catalog:corrupt.png",
      ),
    );
    await assert.rejects(buildRolesCatalog(dir), /does not have a valid PNG, JPEG, or WebP header/u);

    // Extension mismatch (PNG bytes with .webp extension)
    await writeFile(join(assetsDir, "mismatch.webp"), PNG_HEADER);
    await writeFile(
      join(dir, "bad.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: bad").replace(
        "builtin:idea-otter",
        "catalog:mismatch.webp",
      ),
    );
    await assert.rejects(buildRolesCatalog(dir), /does not match detected png image header/u);

    // Oversized (> 2 MiB)
    const oversized = Buffer.alloc(MAX_CATALOG_AVATAR_BYTES + 1);
    PNG_HEADER.copy(oversized, 0);
    await writeFile(join(assetsDir, "huge.png"), oversized);
    await writeFile(
      join(dir, "bad.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: bad").replace(
        "builtin:idea-otter",
        "catalog:huge.png",
      ),
    );
    await assert.rejects(buildRolesCatalog(dir), /exceeds 2097152 bytes/u);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("buildRolesCatalog auto-derives GitHub authorUrl when omitted and preserves explicit authorUrl", async () => {
  const dir = await mkdtemp(join(tmpdir(), "roles-catalog-author-url-"));
  try {
    await writeFile(
      join(dir, "github-handle.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: github-handle")
        .replace("author: contributor", "author: octocat")
        .replace("authorUrl: https://github.com/example\n", ""),
    );
    await writeFile(
      join(dir, "at-github-handle.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: at-github-handle")
        .replace("author: contributor", 'author: "@BytePioneer-AI"')
        .replace("authorUrl: https://github.com/example\n", ""),
    );
    await writeFile(
      join(dir, "explicit-url.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: explicit-url")
        .replace("author: contributor", "author: OpenAI")
        .replace("authorUrl: https://github.com/example", "authorUrl: https://github.com/openai"),
    );
    await writeFile(
      join(dir, "display-name.md"),
      VALID_ROLE_MD.replace("slug: sample-role", "slug: display-name")
        .replace("author: contributor", 'author: "Jane Doe"')
        .replace("authorUrl: https://github.com/example\n", ""),
    );

    const catalog = await buildRolesCatalog(dir);
    const bySlug = new Map(catalog.roles.map((role) => [role.slug, role]));

    assert.equal(bySlug.get("github-handle")?.author, "octocat");
    assert.equal(bySlug.get("github-handle")?.authorUrl, "https://github.com/octocat");

    assert.equal(bySlug.get("at-github-handle")?.author, "@BytePioneer-AI");
    assert.equal(bySlug.get("at-github-handle")?.authorUrl, "https://github.com/BytePioneer-AI");

    assert.equal(bySlug.get("explicit-url")?.author, "OpenAI");
    assert.equal(bySlug.get("explicit-url")?.authorUrl, "https://github.com/openai");

    const displayNameRole = bySlug.get("display-name");
    assert.equal(displayNameRole?.author, "Jane Doe");
    assert.equal(Object.hasOwn(displayNameRole, "authorUrl"), false);

    assert.deepEqual(roleCatalogDocumentSchema.parse(catalog), catalog);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
