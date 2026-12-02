import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  buildRolesCatalog,
  parseRoleMarkdown,
  roleCatalogDocumentSchema,
  serializeRolesCatalog,
} from "./build-roles-catalog.mjs";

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
