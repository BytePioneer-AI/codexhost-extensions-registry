import { lstat, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";

export const OFFICIAL_ROLE_ORDER = ["lead", "reviewer", "frontend-designer"];

export const BUILTIN_ROLE_AVATAR_IDS = [
  "pm-otter",
  "frontend-otter",
  "backend-otter",
  "reviewer-otter",
  "idea-otter",
  "researcher-otter",
  "writer-otter",
  "architect-otter",
  "debugger-otter",
  "tester-otter",
  "classic-otter",
  "ops-otter",
  "security-otter",
  "audio-otter",
  "scholar-otter",
  "data-otter",
  "advisor-otter",
  "builder-otter",
  "wizard-otter",
  "sailor-otter",
];

export const CATALOG_ROLE_AVATAR_PREFIX = "catalog:";
export const CATALOG_ROLE_AVATAR_FILENAME_RE = /^[a-zA-Z0-9_-]{1,64}\.(png|jpg|jpeg|webp)$/u;
export const MAX_CATALOG_AVATAR_BYTES = 2 * 1024 * 1024;
export const GITHUB_USERNAME_RE = /^@?[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/u;

export const roleSlugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/u);
export const roleAccentColorSchema = z.enum(["stone", "rose", "mist", "sage", "amber", "aqua"]);
export const harnessIdSchema = z.string().refine((value) => value.trim().length > 0, {
  message: "Identifier must not be empty or whitespace",
});
export const builtinRoleAvatarSchema = z.templateLiteral([
  "builtin:",
  z.enum(BUILTIN_ROLE_AVATAR_IDS),
]);
export const catalogRoleAvatarSchema = z
  .string()
  .regex(/^catalog:[a-zA-Z0-9_-]{1,64}\.(png|jpg|jpeg|webp)$/u);
export const roleAvatarSchema = z.union([builtinRoleAvatarSchema, catalogRoleAvatarSchema]);

const httpsUrlSchema = z
  .string()
  .url()
  .max(2_048)
  .refine((value) => /^https:\/\//i.test(value), "URL must use https://");

export const localizedRoleTextSchema = z.strictObject({
  en: z.string().trim().min(1).max(2_000),
  "zh-CN": z.string().trim().min(1).max(2_000),
});

export const roleFrontmatterSchema = z.strictObject({
  slug: roleSlugSchema.optional(),
  name: localizedRoleTextSchema,
  description: localizedRoleTextSchema,
  avatar: roleAvatarSchema,
  accentColor: roleAccentColorSchema,
  recommendedHarnessId: harnessIdSchema.optional(),
  author: z.string().trim().min(1).max(128),
  authorUrl: httpsUrlSchema.optional(),
  sourceUrl: httpsUrlSchema.optional(),
  license: z.string().trim().min(1).max(64).optional(),
  official: z.boolean().optional(),
  updatedAt: z.iso.datetime(),
});

export const roleCatalogEntrySchema = z.strictObject({
  slug: roleSlugSchema,
  name: localizedRoleTextSchema,
  description: localizedRoleTextSchema,
  avatar: roleAvatarSchema,
  accentColor: roleAccentColorSchema,
  recommendedHarnessId: harnessIdSchema.optional(),
  author: z.string().trim().min(1).max(128),
  authorUrl: httpsUrlSchema.optional(),
  sourceUrl: httpsUrlSchema.optional(),
  license: z.string().trim().min(1).max(64).optional(),
  official: z.boolean().optional(),
  instructions: z.string().trim().min(1).max(100_000),
  updatedAt: z.iso.datetime(),
});

export const roleCatalogDocumentSchema = z.strictObject({
  formatVersion: z.literal(1),
  generatedAt: z.iso.datetime(),
  roles: z.array(roleCatalogEntrySchema),
});

function parseYamlScalar(raw, sourceLabel, lineNumber) {
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  if (trimmed.startsWith('"')) {
    if (!trimmed.endsWith('"') || trimmed.length < 2) {
      throw new Error(`${sourceLabel}:${lineNumber}: unterminated double-quoted string`);
    }
    try {
      return JSON.parse(trimmed);
    } catch (error) {
      throw new Error(
        `${sourceLabel}:${lineNumber}: invalid double-quoted YAML string (${error.message})`,
        { cause: error },
      );
    }
  }
  if (trimmed.startsWith("'")) {
    if (!trimmed.endsWith("'") || trimmed.length < 2) {
      throw new Error(`${sourceLabel}:${lineNumber}: unterminated single-quoted string`);
    }
    return trimmed.slice(1, -1).replace(/''/gu, "'");
  }
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed === "null" || trimmed === "~") return undefined;
  return trimmed;
}

function parseBlockScalar(lines, startIndex, parentIndent, indicator) {
  const style = indicator[0];
  const chomp = indicator.slice(1);
  let blockIndent;
  const collected = [];
  let index = startIndex;

  while (index < lines.length) {
    const line = lines[index];
    if (line.trim() === "") {
      collected.push("");
      index += 1;
      continue;
    }
    const indent = line.match(/^ */u)[0].length;
    if (indent <= parentIndent) break;
    if (blockIndent === undefined) blockIndent = indent;
    collected.push(line.slice(Math.min(indent, blockIndent)));
    index += 1;
  }

  let text;
  if (style === "|") {
    text = collected.join("\n");
  } else {
    const paragraphs = [];
    let current = [];
    for (const part of collected) {
      if (part === "") {
        if (current.length > 0) {
          paragraphs.push(current.join(" "));
          current = [];
        } else {
          paragraphs.push("");
        }
      } else {
        current.push(part);
      }
    }
    if (current.length > 0) paragraphs.push(current.join(" "));
    text = paragraphs.join("\n");
  }

  if (chomp === "-") {
    text = text.replace(/\n+$/u, "");
  } else if (chomp === "") {
    text = `${text.replace(/\n+$/u, "")}\n`;
  }

  return { value: text, nextIndex: index };
}

function splitKeyValue(trimmedLine, sourceLabel, lineNumber) {
  const match = trimmedLine.match(/^([A-Za-z0-9_-]+|"[^"]+"|'[^']+')\s*:(.*)$/u);
  if (!match) {
    throw new Error(`${sourceLabel}:${lineNumber}: invalid YAML frontmatter line: ${trimmedLine}`);
  }
  let key = match[1];
  if (key.startsWith('"') && key.endsWith('"')) {
    key = JSON.parse(key);
  } else if (key.startsWith("'") && key.endsWith("'")) {
    key = key.slice(1, -1).replace(/''/gu, "'");
  }
  return { key, rest: match[2].trim() };
}

export function parseFrontmatterYaml(yamlText, sourceLabel = "<frontmatter>") {
  const lines = yamlText.split("\n");
  const root = Object.create(null);
  let index = 0;

  while (index < lines.length) {
    const rawLine = lines[index];
    const lineNumber = index + 2;
    if (rawLine.trim() === "" || rawLine.trimStart().startsWith("#")) {
      index += 1;
      continue;
    }
    if (/^\t/u.test(rawLine)) {
      throw new Error(`${sourceLabel}:${lineNumber}: tabs are not allowed for YAML indentation`);
    }
    const indent = rawLine.match(/^ */u)[0].length;
    if (indent !== 0) {
      throw new Error(`${sourceLabel}:${lineNumber}: unexpected top-level indentation`);
    }

    const { key, rest } = splitKeyValue(rawLine, sourceLabel, lineNumber);
    if (Object.hasOwn(root, key)) {
      throw new Error(`${sourceLabel}:${lineNumber}: duplicate frontmatter key "${key}"`);
    }

    if (rest === "|" || rest === "|-" || rest === "|+" || rest === ">" || rest === ">-" || rest === ">+") {
      const parsed = parseBlockScalar(lines, index + 1, 0, rest);
      root[key] = parsed.value;
      index = parsed.nextIndex;
      continue;
    }

    if (rest !== "") {
      root[key] = parseYamlScalar(rest, sourceLabel, lineNumber);
      index += 1;
      continue;
    }

    const nested = Object.create(null);
    let nestedIndent;
    index += 1;
    while (index < lines.length) {
      const childLine = lines[index];
      const childLineNumber = index + 2;
      if (childLine.trim() === "" || childLine.trimStart().startsWith("#")) {
        index += 1;
        continue;
      }
      if (/^\t/u.test(childLine)) {
        throw new Error(`${sourceLabel}:${childLineNumber}: tabs are not allowed for YAML indentation`);
      }
      const childIndent = childLine.match(/^ */u)[0].length;
      if (childIndent === 0) break;
      if (nestedIndent === undefined) nestedIndent = childIndent;
      if (childIndent !== nestedIndent) {
        throw new Error(`${sourceLabel}:${childLineNumber}: inconsistent nested indentation`);
      }
      const { key: childKey, rest: childRest } = splitKeyValue(
        childLine.slice(childIndent),
        sourceLabel,
        childLineNumber,
      );
      if (Object.hasOwn(nested, childKey)) {
        throw new Error(
          `${sourceLabel}:${childLineNumber}: duplicate nested key "${key}.${childKey}"`,
        );
      }
      if (
        childRest === "|" ||
        childRest === "|-" ||
        childRest === "|+" ||
        childRest === ">" ||
        childRest === ">-" ||
        childRest === ">+"
      ) {
        const parsed = parseBlockScalar(lines, index + 1, childIndent, childRest);
        nested[childKey] = parsed.value;
        index = parsed.nextIndex;
      } else {
        nested[childKey] = parseYamlScalar(childRest, sourceLabel, childLineNumber);
        index += 1;
      }
    }

    root[key] = { ...nested };
  }

  return { ...root };
}

export function parseRoleMarkdown(raw, sourceLabel = "<role.md>") {
  const normalized = raw.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n");
  if (!/^---[ \t]*\n/u.test(normalized)) {
    throw new Error(`${sourceLabel}: missing opening YAML frontmatter delimiter "---"`);
  }

  const lines = normalized.split("\n");
  let closingIndex = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].trim() === "---") {
      closingIndex = i;
      break;
    }
  }
  if (closingIndex === -1) {
    throw new Error(`${sourceLabel}: missing closing YAML frontmatter delimiter "---"`);
  }

  const yamlText = lines.slice(1, closingIndex).join("\n");
  const body = lines.slice(closingIndex + 1).join("\n").trim();
  const frontmatter = parseFrontmatterYaml(yamlText, sourceLabel);
  return { frontmatter, instructions: body };
}

export function compareRoleEntries(a, b) {
  const aOfficial = a.official === true;
  const bOfficial = b.official === true;
  if (aOfficial !== bOfficial) return aOfficial ? -1 : 1;

  if (aOfficial && bOfficial) {
    const aRank = OFFICIAL_ROLE_ORDER.indexOf(a.slug);
    const bRank = OFFICIAL_ROLE_ORDER.indexOf(b.slug);
    if (aRank !== -1 || bRank !== -1) {
      if (aRank === -1) return 1;
      if (bRank === -1) return -1;
      if (aRank !== bRank) return aRank - bRank;
    }
  }

  return a.slug.localeCompare(b.slug, "en");
}

export function resolveAuthorUrl(author, authorUrl) {
  if (authorUrl !== undefined) return authorUrl;
  if (GITHUB_USERNAME_RE.test(author)) {
    const handle = author.startsWith("@") ? author.slice(1) : author;
    return `https://github.com/${handle}`;
  }
  return undefined;
}

function buildRoleEntry(slug, raw, sourceLabel) {
  const { frontmatter: rawFrontmatter, instructions } = parseRoleMarkdown(raw, sourceLabel);
  let frontmatter;
  try {
    frontmatter = roleFrontmatterSchema.parse(rawFrontmatter);
  } catch (error) {
    throw new Error(`${sourceLabel}: invalid frontmatter: ${error.message}`, { cause: error });
  }

  if (frontmatter.slug !== undefined && frontmatter.slug !== slug) {
    throw new Error(
      `${sourceLabel}: frontmatter slug "${frontmatter.slug}" does not match filename slug "${slug}"`,
    );
  }

  const resolvedAuthorUrl = resolveAuthorUrl(frontmatter.author, frontmatter.authorUrl);

  const candidate = {
    slug,
    name: frontmatter.name,
    description: frontmatter.description,
    avatar: frontmatter.avatar,
    accentColor: frontmatter.accentColor,
    ...(frontmatter.recommendedHarnessId !== undefined
      ? { recommendedHarnessId: frontmatter.recommendedHarnessId }
      : {}),
    author: frontmatter.author,
    ...(resolvedAuthorUrl !== undefined ? { authorUrl: resolvedAuthorUrl } : {}),
    ...(frontmatter.sourceUrl !== undefined ? { sourceUrl: frontmatter.sourceUrl } : {}),
    ...(frontmatter.license !== undefined ? { license: frontmatter.license } : {}),
    ...(frontmatter.official !== undefined ? { official: frontmatter.official } : {}),
    instructions,
    updatedAt: frontmatter.updatedAt,
  };

  try {
    return roleCatalogEntrySchema.parse(candidate);
  } catch (error) {
    throw new Error(`${sourceLabel}: invalid role entry: ${error.message}`, { cause: error });
  }
}

function detectImageFormat(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") {
    return "png";
  }
  if (bytes.length >= 3 && bytes.subarray(0, 3).toString("hex") === "ffd8ff") {
    return "jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

async function validateCatalogAvatarAsset(rolesDirPath, avatar, sourceLabel) {
  if (!avatar.startsWith(CATALOG_ROLE_AVATAR_PREFIX)) return;

  const filename = avatar.slice(CATALOG_ROLE_AVATAR_PREFIX.length);
  const match = filename.match(CATALOG_ROLE_AVATAR_FILENAME_RE);
  if (!match) {
    throw new Error(`${sourceLabel}: invalid catalog avatar filename "${filename}"`);
  }

  const ext = match[1];
  const expectedFormat = ext === "jpg" ? "jpeg" : ext;
  const assetPath = join(rolesDirPath, "assets", filename);

  let info;
  try {
    info = await lstat(assetPath);
  } catch (error) {
    throw new Error(
      `${sourceLabel}: missing custom avatar asset "roles/assets/${filename}"`,
      { cause: error },
    );
  }

  if (!info.isFile()) {
    throw new Error(
      `${sourceLabel}: custom avatar asset "roles/assets/${filename}" must be a regular file`,
    );
  }
  if (info.size === 0) {
    throw new Error(
      `${sourceLabel}: custom avatar asset "roles/assets/${filename}" must not be empty`,
    );
  }
  if (info.size > MAX_CATALOG_AVATAR_BYTES) {
    throw new Error(
      `${sourceLabel}: custom avatar asset "roles/assets/${filename}" exceeds ${MAX_CATALOG_AVATAR_BYTES} bytes (${info.size} bytes)`,
    );
  }

  const bytes = await readFile(assetPath);
  if (bytes.length === 0 || bytes.length > MAX_CATALOG_AVATAR_BYTES) {
    throw new Error(
      `${sourceLabel}: custom avatar asset "roles/assets/${filename}" has invalid size (${bytes.length} bytes)`,
    );
  }

  const detectedFormat = detectImageFormat(bytes);
  if (detectedFormat === null) {
    throw new Error(
      `${sourceLabel}: custom avatar asset "roles/assets/${filename}" does not have a valid PNG, JPEG, or WebP header`,
    );
  }
  if (detectedFormat !== expectedFormat) {
    throw new Error(
      `${sourceLabel}: custom avatar asset "roles/assets/${filename}" extension ".${ext}" does not match detected ${detectedFormat} image header`,
    );
  }
}

export async function buildRolesCatalog(rolesDir = new URL("roles/", import.meta.url)) {
  const dirPath = resolve(rolesDir instanceof URL ? fileURLToPath(rolesDir) : rolesDir);
  const dirInfo = await lstat(dirPath);
  if (!dirInfo.isDirectory()) {
    throw new Error(`Expected a roles directory: ${dirPath}`);
  }

  const entries = await readdir(dirPath, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name, "en"));

  const seenSlugs = new Set();
  const roles = [];

  for (const entry of entries) {
    if (!entry.name.toLowerCase().endsWith(".md")) continue;
    const slug = entry.name.slice(0, -3);
    if (!entry.isFile() || !entry.name.endsWith(".md") || !roleSlugSchema.safeParse(slug).success) {
      throw new Error(
        `Invalid role filename (expected a regular <slug>.md file matching ^[a-z0-9][a-z0-9-]{0,63}$): ${entry.name}`,
      );
    }
    if (seenSlugs.has(slug)) {
      throw new Error(`Duplicate role slug: ${slug}`);
    }
    seenSlugs.add(slug);

    const filePath = join(dirPath, entry.name);
    const raw = await readFile(filePath, "utf8");
    const roleEntry = buildRoleEntry(slug, raw, `roles/${entry.name}`);
    await validateCatalogAvatarAsset(dirPath, roleEntry.avatar, `roles/${entry.name}`);
    roles.push(roleEntry);
  }

  roles.sort(compareRoleEntries);

  let maxUpdatedAtMs = 0;
  for (const role of roles) {
    const ms = Date.parse(role.updatedAt);
    if (ms > maxUpdatedAtMs) maxUpdatedAtMs = ms;
  }
  const generatedAt = new Date(maxUpdatedAtMs).toISOString();

  return roleCatalogDocumentSchema.parse({
    formatVersion: 1,
    generatedAt,
    roles,
  });
}

export function serializeRolesCatalog(catalog) {
  return `${JSON.stringify(catalog, null, 2)}\n`;
}

async function runCli(argv) {
  let checkOnly = false;
  let rolesDir = fileURLToPath(new URL("roles/", import.meta.url));
  let outputPath = fileURLToPath(new URL("roles-catalog.json", import.meta.url));

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check" || arg === "--check-only") {
      checkOnly = true;
    } else if (arg === "--roles-dir") {
      rolesDir = resolve(argv[++i] ?? "");
    } else if (arg === "--output") {
      outputPath = resolve(argv[++i] ?? "");
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const catalog = await buildRolesCatalog(rolesDir);
  const serialized = serializeRolesCatalog(catalog);

  if (checkOnly) {
    let existing;
    try {
      existing = await readFile(outputPath, "utf8");
    } catch (error) {
      throw new Error(
        `Missing ${outputPath}. Run "node build-roles-catalog.mjs" to generate it.`,
        { cause: error },
      );
    }
    if (existing !== serialized) {
      throw new Error(
        `${outputPath} is out of date with ${rolesDir}. Run "node build-roles-catalog.mjs" and commit the updated file.`,
      );
    }
    console.log(
      `OK: ${catalog.roles.length} roles validated and ${outputPath} is up to date (generatedAt=${catalog.generatedAt}).`,
    );
    return;
  }

  const tmpPath = `${outputPath}.tmp`;
  await writeFile(tmpPath, serialized, "utf8");
  await rename(tmpPath, outputPath);
  console.log(
    `Generated ${outputPath} with ${catalog.roles.length} roles (generatedAt=${catalog.generatedAt}).`,
  );
}

const isEntrypoint =
  process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isEntrypoint) {
  runCli(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
