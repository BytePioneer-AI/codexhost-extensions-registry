import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import {
  createGitHubAppJwt,
  GitHubAuthError,
  parsePrivateKeyPemToPkcs8,
  resetGitHubAuthCache,
  resolveGitHubToken,
} from "./github-auth.js";

const { publicKey, privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

const pkcs1Pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
const pkcs8Pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

assert.ok(pkcs1Pem.includes("-----BEGIN RSA PRIVATE KEY-----"));
assert.ok(pkcs8Pem.includes("-----BEGIN PRIVATE KEY-----"));

function decodeBase64UrlJson(segment) {
  const padded = segment.replace(/-/gu, "+").replace(/_/gu, "/");
  const jsonText = Buffer.from(padded, "base64").toString("utf8");
  return JSON.parse(jsonText);
}

function verifyAndDecodeJwt(jwt) {
  const parts = jwt.split(".");
  assert.equal(parts.length, 3, "JWT must have 3 dot-separated segments");
  const [headerB64, payloadB64, sigB64] = parts;
  const signingInput = `${headerB64}.${payloadB64}`;
  const signature = Buffer.from(sigB64.replace(/-/gu, "+").replace(/_/gu, "/"), "base64");
  const valid = verify("RSA-SHA256", Buffer.from(signingInput, "utf8"), publicKey, signature);
  assert.equal(valid, true, "RS256 JWT signature must verify with RSA public key");
  return {
    header: decodeBase64UrlJson(headerB64),
    payload: decodeBase64UrlJson(payloadB64),
  };
}

test("createGitHubAppJwt signs valid RS256 JWT for both PKCS#1 and PKCS#8 PEM (including literal \\n and CRLF)", async () => {
  const nowMs = Date.parse("2026-12-29T10:00:00.000Z");
  const nowSec = Math.floor(nowMs / 1000);
  const appId = "1234567";

  const variants = [
    ["pkcs1 standard", pkcs1Pem],
    ["pkcs8 standard", pkcs8Pem],
    ["pkcs1 literal \\n", pkcs1Pem.replace(/\n/gu, "\\n")],
    ["pkcs8 literal \\n", pkcs8Pem.replace(/\n/gu, "\\n")],
    ["pkcs1 CRLF", pkcs1Pem.replace(/\n/gu, "\r\n")],
    ["pkcs8 CRLF", pkcs8Pem.replace(/\n/gu, "\r\n")],
  ];

  for (const [label, pem] of variants) {
    const jwt = await createGitHubAppJwt({ appId, privateKeyPem: pem, nowMs });
    const { header, payload } = verifyAndDecodeJwt(jwt);
    assert.deepEqual(header, { alg: "RS256", typ: "JWT" }, `${label}: header mismatch`);
    assert.equal(payload.iss, appId, `${label}: iss mismatch`);
    assert.equal(payload.iat, nowSec - 60, `${label}: iat mismatch`);
    assert.equal(payload.exp, nowSec + 9 * 60, `${label}: exp mismatch`);
  }
});

test("resolveGitHubToken exchanges valid JWT for installation token with both PKCS#1 and PKCS#8 keys", async () => {
  const nowMs = Date.parse("2026-12-29T10:00:00.000Z");
  const nowSec = Math.floor(nowMs / 1000);

  for (const [label, pem, appId, installationId] of [
    ["PKCS#1", pkcs1Pem, "2001", "9001"],
    ["PKCS#8", pkcs8Pem, "2002", "9002"],
  ]) {
    resetGitHubAuthCache();
    const requests = [];
    const token = await resolveGitHubToken(
      {
        GITHUB_APP_ID: ` ${appId} `,
        GITHUB_APP_INSTALLATION_ID: ` ${installationId} `,
        GITHUB_APP_PRIVATE_KEY: pem,
        GITHUB_TOKEN: "ghp_should_not_be_used",
      },
      {
        nowMs,
        fetchImpl: async (url, init) => {
          requests.push({ url: String(url), method: init.method, headers: init.headers });
          return Response.json({
            token: `ghs_token_${installationId}`,
            expires_at: new Date(nowMs + 60 * 60 * 1000).toISOString(),
          });
        },
      },
    );

    assert.equal(token, `ghs_token_${installationId}`, `${label}: returned token mismatch`);
    assert.equal(requests.length, 1, `${label}: expected single token exchange request`);
    assert.equal(
      requests[0].url,
      `https://api.github.com/app/installations/${installationId}/access_tokens`,
    );
    assert.equal(requests[0].method, "POST");
    assert.equal(requests[0].headers.Accept, "application/vnd.github+json");
    assert.equal(requests[0].headers["X-GitHub-Api-Version"], "2022-11-28");
    assert.ok(requests[0].headers.Authorization.startsWith("Bearer "));

    const jwt = requests[0].headers.Authorization.slice("Bearer ".length);
    const { payload } = verifyAndDecodeJwt(jwt);
    assert.equal(payload.iss, appId);
    assert.equal(payload.iat, nowSec - 60);
    assert.equal(payload.exp, nowSec + 9 * 60);
  }
});

test("resolveGitHubToken caches by (appId, installationId) and refreshes 5 minutes before expiry", async () => {
  resetGitHubAuthCache();
  const baseMs = Date.parse("2026-12-29T10:00:00.000Z");
  let fetchCount = 0;

  const fetchImpl = async (url) => {
    fetchCount += 1;
    const match = /\/installations\/(\d+)\/access_tokens$/u.exec(String(url));
    assert.ok(match);
    const instId = match[1];
    return Response.json({
      token: `ghs_${instId}_${fetchCount}`,
      expires_at: new Date(baseMs + 60 * 60 * 1000).toISOString(),
    });
  };

  const envA = {
    GITHUB_APP_ID: "3001",
    GITHUB_APP_INSTALLATION_ID: "4001",
    GITHUB_APP_PRIVATE_KEY: pkcs1Pem,
  };
  const envB = {
    GITHUB_APP_ID: "3001",
    GITHUB_APP_INSTALLATION_ID: "4002",
    GITHUB_APP_PRIVATE_KEY: pkcs1Pem,
  };

  // Initial fetch
  const t1 = await resolveGitHubToken(envA, { nowMs: baseMs, fetchImpl });
  assert.equal(t1, "ghs_4001_1");
  assert.equal(fetchCount, 1);

  // 54m59s later (5m01s before expiry): cache hit
  const t2 = await resolveGitHubToken(envA, {
    nowMs: baseMs + 55 * 60 * 1000 - 1000,
    fetchImpl,
  });
  assert.equal(t2, "ghs_4001_1");
  assert.equal(fetchCount, 1);

  // Separate installationId uses distinct cache slot
  const tOther = await resolveGitHubToken(envB, {
    nowMs: baseMs + 10 * 60 * 1000,
    fetchImpl,
  });
  assert.equal(tOther, "ghs_4002_2");
  assert.equal(fetchCount, 2);

  // Exactly 5m before expiry: triggers automatic refresh
  const t3 = await resolveGitHubToken(envA, {
    nowMs: baseMs + 55 * 60 * 1000,
    fetchImpl,
  });
  assert.equal(t3, "ghs_4001_3");
  assert.equal(fetchCount, 3);
});

test("resolveGitHubToken throws clear error when only 1 or 2 GitHub App fields are configured", async () => {
  resetGitHubAuthCache();
  let calledFetch = false;
  const fetchImpl = async () => {
    calledFetch = true;
    throw new Error("Should not fetch");
  };

  await assert.rejects(
    () =>
      resolveGitHubToken(
        {
          GITHUB_APP_ID: "1234",
          GITHUB_APP_INSTALLATION_ID: "5678",
          GITHUB_TOKEN: "ghp_fallback_must_not_mask_partial_app_config",
        },
        { fetchImpl },
      ),
    (error) => {
      assert.ok(error instanceof GitHubAuthError);
      assert.equal(
        error.safeMessage,
        "Incomplete GitHub App credentials: missing GITHUB_APP_PRIVATE_KEY",
      );
      return true;
    },
  );

  await assert.rejects(
    () =>
      resolveGitHubToken(
        {
          GITHUB_APP_PRIVATE_KEY: pkcs1Pem,
        },
        { fetchImpl },
      ),
    (error) => {
      assert.ok(error instanceof GitHubAuthError);
      assert.equal(
        error.safeMessage,
        "Incomplete GitHub App credentials: missing GITHUB_APP_ID, GITHUB_APP_INSTALLATION_ID",
      );
      assert.equal(error.message.includes("BEGIN RSA PRIVATE KEY"), false);
      return true;
    },
  );

  assert.equal(calledFetch, false);
});

test("resolveGitHubToken falls back to GITHUB_TOKEN when all GitHub App fields are unset", async () => {
  resetGitHubAuthCache();
  let calledFetch = false;
  const fetchImpl = async () => {
    calledFetch = true;
    throw new Error("Should not fetch");
  };

  const token = await resolveGitHubToken({ GITHUB_TOKEN: "  ghp_legacy_pat  " }, { fetchImpl });
  assert.equal(token, "ghp_legacy_pat");
  assert.equal(calledFetch, false);

  await assert.rejects(
    () => resolveGitHubToken({}, { fetchImpl }),
    (error) => {
      assert.ok(error instanceof GitHubAuthError);
      assert.equal(error.safeMessage, "Missing GitHub credentials");
      return true;
    },
  );
});

test("resolveGitHubToken reports clean errors on non-2xx GitHub API responses and invalid inputs without leaking secrets", async () => {
  resetGitHubAuthCache();
  const env = {
    GITHUB_APP_ID: "9999",
    GITHUB_APP_INSTALLATION_ID: "8888",
    GITHUB_APP_PRIVATE_KEY: pkcs1Pem,
  };

  for (const status of [401, 403, 500]) {
    await assert.rejects(
      () =>
        resolveGitHubToken(env, {
          fetchImpl: async () =>
            new Response(`Sensitive upstream error with token ghs_secret_${status}`, { status }),
        }),
      (error) => {
        assert.ok(error instanceof GitHubAuthError);
        assert.equal(error.safeMessage, `GitHub App token HTTP ${status}`);
        assert.equal(error.message.includes("ghs_secret"), false);
        assert.equal(error.message.includes("BEGIN RSA PRIVATE KEY"), false);
        return true;
      },
    );
  }

  await assert.rejects(
    () =>
      resolveGitHubToken(
        {
          GITHUB_APP_ID: "9999",
          GITHUB_APP_INSTALLATION_ID: "8888/evil",
          GITHUB_APP_PRIVATE_KEY: pkcs1Pem,
        },
        { fetchImpl: async () => new Response(null, { status: 200 }) },
      ),
    (error) => {
      assert.ok(error instanceof GitHubAuthError);
      assert.equal(error.safeMessage, "Invalid GITHUB_APP_INSTALLATION_ID");
      return true;
    },
  );

  assert.throws(
    () => parsePrivateKeyPemToPkcs8("-----BEGIN EC PRIVATE KEY-----\nZm9v\n-----END EC PRIVATE KEY-----"),
    (error) => error instanceof GitHubAuthError && error.safeMessage === "Invalid GITHUB_APP_PRIVATE_KEY",
  );
});
