#!/usr/bin/env node
/**
 * 租户接入自检：在写业务代码之前，先确认平台侧配置是否就绪。
 *
 *   node scripts/tenant-selfcheck.mjs --issuer https://auth.example.com
 *   node scripts/tenant-selfcheck.mjs --issuer https://auth.example.com \
 *     --client-id cs_xxx --redirect-uri https://app.example.com/api/auth/oidc/callback
 *
 * 只做只读探测，不发送任何凭据，不修改远端状态。
 */
import { createCodeChallenge, randomToken } from "../sdks/oidc-client/src/index.js";

const TIMEOUT_MS = 10_000;

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    if (key === "json") {
      out.json = true;
      continue;
    }
    const value = argv[i + 1];
    if (!value || value.startsWith("--")) {
      out[key] = true;
      continue;
    }
    out[key] = value;
    i += 1;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (!args.issuer || args.issuer === true) {
  console.error("用法: node scripts/tenant-selfcheck.mjs --issuer https://auth.example.com [--client-id] [--redirect-uri] [--json]");
  process.exit(2);
}

const issuer = String(args.issuer).replace(/\/+$/u, "");
const results = [];
let failed = 0;

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failed += 1;
  if (!args.json) console.log(`${ok ? "✓" : "✗"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function getJson(url) {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return { status: response.status, body, text };
}

async function main() {
  let discovery;
  try {
    const { status, body } = await getJson(`${issuer}/.well-known/openid-configuration`);
    if (status !== 200 || !body) {
      record("discovery 可访问", false, `HTTP ${status}`);
      return;
    }
    discovery = body;
    record("discovery 可访问", true);
  } catch (error) {
    record("discovery 可访问", false, error.message);
    return;
  }

  record(
    "discovery.issuer 与配置一致",
    String(discovery.issuer || "").replace(/\/+$/u, "") === issuer,
    `issuer=${discovery.issuer}`,
  );

  const endpoints = [
    ["authorization_endpoint", "授权端点"],
    ["token_endpoint", "换票端点"],
    ["userinfo_endpoint", "用户信息端点"],
    ["jwks_uri", "JWKS 地址"],
    ["end_session_endpoint", "结束会话端点"],
  ];
  for (const [key, label] of endpoints) {
    record(`${label}已声明`, typeof discovery[key] === "string" && discovery[key].startsWith("https://"), discovery[key]);
  }

  const methods = discovery.code_challenge_methods_supported || [];
  record("PKCE 支持 S256", methods.includes("S256"), methods.join(",") || "未声明");

  const grants = discovery.grant_types_supported || [];
  record("未开放 refresh_token", !grants.includes("refresh_token"), grants.join(","));

  const authMethods = discovery.token_endpoint_auth_methods_supported || [];
  record(
    "换票端点支持 confidential 认证",
    authMethods.includes("client_secret_basic") || authMethods.includes("client_secret_post"),
    authMethods.join(",") || "未声明",
  );
  record("未开放 public client", !authMethods.includes("none"), authMethods.join(","));

  if (discovery.jwks_uri) {
    try {
      const { status, body } = await getJson(discovery.jwks_uri);
      const keys = body?.keys || [];
      const signingKeys = keys.filter(
        (key) =>
          Boolean(key.kid) &&
          (key.use === undefined || key.use === "sig") &&
          ((key.kty === "OKP" && key.crv === "Ed25519") ||
            (key.kty === "EC" && key.crv === "P-256") ||
            key.kty === "RSA"),
      );
      record(
        "JWKS 可访问且含签名公钥（EdDSA/ES256/RS256）",
        status === 200 && signingKeys.length > 0,
        `keys=${keys.length}, signing=${signingKeys.length}`,
      );
    } catch (error) {
      record("JWKS 可访问且含签名公钥（EdDSA/ES256/RS256）", false, error.message);
    }
  }

  if (args["client-id"] && args["redirect-uri"]) {
    const verifier = randomToken(32);
    const url = new URL(discovery.authorization_endpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", String(args["client-id"]));
    url.searchParams.set("redirect_uri", String(args["redirect-uri"]));
    url.searchParams.set("scope", "openid profile email");
    url.searchParams.set("state", randomToken(16));
    url.searchParams.set("nonce", randomToken(16));
    url.searchParams.set("code_challenge", await createCodeChallenge(verifier));
    url.searchParams.set("code_challenge_method", "S256");

    try {
      const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
      const location = response.headers.get("location") || "";
      const ok = response.status >= 300 && response.status < 400 && !location.includes("error=");
      record("授权请求被接受（跳转登录页）", ok, `HTTP ${response.status}${location ? ` → ${location.slice(0, 80)}` : ""}`);
    } catch (error) {
      record("授权请求被接受（跳转登录页）", false, error.message);
    }
  } else if (!args.json) {
    console.log("· 跳过授权探测（未提供 --client-id 与 --redirect-uri）");
  }

  if (args.json) {
    console.log(JSON.stringify({ issuer, passed: results.length - failed, failed, results }, null, 2));
  } else {
    console.log(`\n${results.length - failed}/${results.length} 项通过`);
  }
  process.exit(failed === 0 ? 0 : 1);
}

await main();
