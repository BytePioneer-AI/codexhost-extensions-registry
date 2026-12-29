const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_API_VERSION = "2022-11-28";
const WORKER_USER_AGENT = "codexhost-extensions-registry-worker";

const JWT_IAT_SKEW_SECONDS = 60;
const JWT_EXP_TTL_SECONDS = 9 * 60;
const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;
const DEFAULT_INSTALLATION_TOKEN_TTL_MS = 60 * 60 * 1000;

const INSTALLATION_ID_PATTERN = /^\d+$/u;
const PKCS8_PEM_PATTERN =
  /^-----BEGIN PRIVATE KEY-----\s*([A-Za-z0-9+/=\s]+?)\s*-----END PRIVATE KEY-----$/u;
const PKCS1_PEM_PATTERN =
  /^-----BEGIN RSA PRIVATE KEY-----\s*([A-Za-z0-9+/=\s]+?)\s*-----END RSA PRIVATE KEY-----$/u;

// RFC 5208 PrivateKeyInfo fixed fields for rsaEncryption (OID 1.2.840.113549.1.1.1 + NULL)
const PKCS8_VERSION_DER = new Uint8Array([0x02, 0x01, 0x00]);
const RSA_ALGORITHM_IDENTIFIER_DER = new Uint8Array([
  0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
]);

const textEncoder = new TextEncoder();
const installationTokenCache = new Map();

export class GitHubAuthError extends Error {
  constructor(safeMessage) {
    super(safeMessage);
    this.name = "GitHubAuthError";
    this.safeMessage = safeMessage;
  }
}

export function resetGitHubAuthCache() {
  installationTokenCache.clear();
}

function encodeAsn1Length(length) {
  if (length < 0x80) {
    return new Uint8Array([length]);
  }
  const octets = [];
  let remaining = length;
  while (remaining > 0) {
    octets.unshift(remaining & 0xff);
    remaining >>>= 8;
  }
  return new Uint8Array([0x80 | octets.length, ...octets]);
}

function concatBytes(...chunks) {
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.length;
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

function wrapPkcs1InPkcs8(pkcs1Der) {
  if (!(pkcs1Der instanceof Uint8Array) || pkcs1Der.length < 2 || pkcs1Der[0] !== 0x30) {
    throw new GitHubAuthError("Invalid GITHUB_APP_PRIVATE_KEY");
  }
  const privateKeyOctetString = concatBytes(
    new Uint8Array([0x04]),
    encodeAsn1Length(pkcs1Der.length),
    pkcs1Der,
  );
  const body = concatBytes(PKCS8_VERSION_DER, RSA_ALGORITHM_IDENTIFIER_DER, privateKeyOctetString);
  return concatBytes(new Uint8Array([0x30]), encodeAsn1Length(body.length), body);
}

function decodeBase64(rawBase64) {
  const compact = rawBase64.replace(/\s+/gu, "");
  if (!compact || compact.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(compact)) {
    throw new GitHubAuthError("Invalid GITHUB_APP_PRIVATE_KEY");
  }
  try {
    const binary = atob(compact);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    throw new GitHubAuthError("Invalid GITHUB_APP_PRIVATE_KEY");
  }
}

function bytesToBase64Url(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
}

function encodeJsonBase64Url(value) {
  return bytesToBase64Url(textEncoder.encode(JSON.stringify(value)));
}

function normalizePem(rawPem) {
  if (typeof rawPem !== "string") return "";
  return rawPem
    .replace(/\\r\\n/gu, "\n")
    .replace(/\\n/gu, "\n")
    .replace(/\r\n?/gu, "\n")
    .trim();
}

export function parsePrivateKeyPemToPkcs8(rawPem) {
  const normalized = normalizePem(rawPem);
  if (!normalized) {
    throw new GitHubAuthError("Invalid GITHUB_APP_PRIVATE_KEY");
  }

  const pkcs8Match = PKCS8_PEM_PATTERN.exec(normalized);
  if (pkcs8Match) {
    return decodeBase64(pkcs8Match[1]);
  }

  const pkcs1Match = PKCS1_PEM_PATTERN.exec(normalized);
  if (pkcs1Match) {
    return wrapPkcs1InPkcs8(decodeBase64(pkcs1Match[1]));
  }

  throw new GitHubAuthError("Invalid GITHUB_APP_PRIVATE_KEY");
}

export async function createGitHubAppJwt({ appId, privateKeyPem, nowMs = Date.now() }) {
  const trimmedAppId = typeof appId === "string" ? appId.trim() : "";
  if (!trimmedAppId) {
    throw new GitHubAuthError("Incomplete GitHub App credentials: missing GITHUB_APP_ID");
  }

  const pkcs8Der = parsePrivateKeyPemToPkcs8(privateKeyPem);
  let signingKey;
  try {
    signingKey = await crypto.subtle.importKey(
      "pkcs8",
      pkcs8Der,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
  } catch {
    throw new GitHubAuthError("Invalid GITHUB_APP_PRIVATE_KEY");
  }

  const nowSec = Math.floor(nowMs / 1000);
  const headerB64 = encodeJsonBase64Url({ alg: "RS256", typ: "JWT" });
  const payloadB64 = encodeJsonBase64Url({
    iat: nowSec - JWT_IAT_SKEW_SECONDS,
    exp: nowSec + JWT_EXP_TTL_SECONDS,
    iss: trimmedAppId,
  });
  const signingInput = `${headerB64}.${payloadB64}`;

  let signatureBuffer;
  try {
    signatureBuffer = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      signingKey,
      textEncoder.encode(signingInput),
    );
  } catch {
    throw new GitHubAuthError("Failed to sign GitHub App JWT");
  }

  return `${signingInput}.${bytesToBase64Url(new Uint8Array(signatureBuffer))}`;
}

export async function resolveGitHubToken(
  env = {},
  { nowMs = Date.now(), fetchImpl = globalThis.fetch } = {},
) {
  const appId = typeof env.GITHUB_APP_ID === "string" ? env.GITHUB_APP_ID.trim() : "";
  const installationId =
    typeof env.GITHUB_APP_INSTALLATION_ID === "string"
      ? env.GITHUB_APP_INSTALLATION_ID.trim()
      : "";
  const privateKey =
    typeof env.GITHUB_APP_PRIVATE_KEY === "string" ? env.GITHUB_APP_PRIVATE_KEY.trim() : "";

  const configuredCount = Number(Boolean(appId)) + Number(Boolean(installationId)) + Number(Boolean(privateKey));

  if (configuredCount > 0 && configuredCount < 3) {
    const missing = [];
    if (!appId) missing.push("GITHUB_APP_ID");
    if (!installationId) missing.push("GITHUB_APP_INSTALLATION_ID");
    if (!privateKey) missing.push("GITHUB_APP_PRIVATE_KEY");
    throw new GitHubAuthError(`Incomplete GitHub App credentials: missing ${missing.join(", ")}`);
  }

  if (configuredCount === 0) {
    const fallbackToken = typeof env.GITHUB_TOKEN === "string" ? env.GITHUB_TOKEN.trim() : "";
    if (!fallbackToken) {
      throw new GitHubAuthError("Missing GitHub credentials");
    }
    return fallbackToken;
  }

  if (!INSTALLATION_ID_PATTERN.test(installationId)) {
    throw new GitHubAuthError("Invalid GITHUB_APP_INSTALLATION_ID");
  }

  const cacheKey = `${appId}:${installationId}`;
  const cached = installationTokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs - nowMs > TOKEN_REFRESH_BUFFER_MS) {
    return cached.token;
  }

  const jwt = await createGitHubAppJwt({ appId, privateKeyPem: privateKey, nowMs });

  let response;
  try {
    response = await fetchImpl(`${GITHUB_API_BASE}/app/installations/${installationId}/access_tokens`, {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${jwt}`,
        "User-Agent": WORKER_USER_AGENT,
        "X-GitHub-Api-Version": GITHUB_API_VERSION,
      },
    });
  } catch {
    throw new GitHubAuthError("GitHub App token network error");
  }

  if (!response.ok) {
    await response.body?.cancel?.().catch(() => {});
    throw new GitHubAuthError(`GitHub App token HTTP ${response.status}`);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new GitHubAuthError("GitHub App token invalid JSON response");
  }

  const token = typeof payload?.token === "string" ? payload.token.trim() : "";
  if (!token) {
    throw new GitHubAuthError("GitHub App token response missing token");
  }

  const parsedExpiresAt =
    typeof payload.expires_at === "string" ? Date.parse(payload.expires_at) : Number.NaN;
  const expiresAtMs = Number.isFinite(parsedExpiresAt)
    ? parsedExpiresAt
    : nowMs + DEFAULT_INSTALLATION_TOKEN_TTL_MS;

  installationTokenCache.set(cacheKey, { token, expiresAtMs });
  return token;
}
