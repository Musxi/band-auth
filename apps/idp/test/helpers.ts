import { createAuth, isSyntheticEmail } from "@idp/auth";
import type { MailMessage, Mailer } from "@idp/mailer";
import worker, { type Env } from "../src/index";

export const IDP_ORIGIN = "https://auth.api.band";

/** 轻量内存邮件 Sink：用于 workerd 集成测试捕获验证/重置链接，严格模拟合成邮箱零发信 */
export function createTestMailSink() {
  const sent: MailMessage[] = [];
  const mailer: Mailer = {
    async send(message: MailMessage) {
      if (isSyntheticEmail(message.to)) {
        return { ok: false as const, skipped: "synthetic" as const };
      }
      sent.push(message);
      return { ok: true as const, id: `test-mail-${sent.length}` };
    },
  };
  return {
    mailer,
    sent,
    lastFor(email: string): MailMessage | undefined {
      return [...sent].reverse().find((m) => m.to === email);
    },
    clear() {
      sent.length = 0;
    },
  };
}

/** 轻量 CookieJar：跨多次 worker.fetch 维护 Set-Cookie */
export class CookieJar {
  private readonly cookies = new Map<string, string>();

  capture(response: Response): void {
    const rawHeaders = response.headers as Headers & { getSetCookie?: () => string[] };
    const setCookies: string[] =
      typeof rawHeaders.getSetCookie === "function"
        ? rawHeaders.getSetCookie()
        : response.headers.has("set-cookie")
          ? [response.headers.get("set-cookie")!]
          : [];

    for (const raw of setCookies) {
      const pair = raw.split(";")[0]?.trim();
      if (!pair) continue;
      const eq = pair.indexOf("=");
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (!value || /max-age=0/i.test(raw)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  header(): string {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  hasAny(): boolean {
    return this.cookies.size > 0;
  }

  clear(): void {
    this.cookies.clear();
  }
}

let ipSeq = 1;

export async function workerFetch(
  env: Env,
  pathOrUrl: string,
  init: RequestInit = {},
  jar?: CookieJar,
): Promise<Response> {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${IDP_ORIGIN}${pathOrUrl}`;
  const headers = new Headers(init.headers);
  if (jar && jar.hasAny() && !headers.has("cookie")) {
    headers.set("cookie", jar.header());
  }
  if (!headers.has("cf-connecting-ip")) {
    headers.set("cf-connecting-ip", "198.51.100.10");
  }
  if (!headers.has("origin") && init.method && init.method !== "GET" && init.method !== "HEAD") {
    headers.set("origin", IDP_ORIGIN);
  }
  const req = new Request(url, { ...init, headers });
  const res = await worker.fetch(req, env);
  if (jar) jar.capture(res);
  return res;
}

function nextTestIp(): string {
  ipSeq = (ipSeq % 240) + 1;
  return `198.51.100.${ipSeq}`;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function generatePkce(): Promise<{ verifier: string; challenge: string }> {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  const verifier = toBase64Url(raw);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = toBase64Url(new Uint8Array(digest));
  return { verifier, challenge };
}

export interface SeededClient {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  postLogoutRedirectUri: string;
}

let clientSeedSeq = 0;

/**
 * 通过官方服务端 API 在 D1 创建 confidential OIDC client，并强制直写安全四字段：
 * subjectType='pairwise'、enableEndSession=1、skipConsent=1、requirePKCE=1。
 */
export async function seedOAuthClient(
  env: Env,
  overrides: {
    name?: string;
    redirectUri?: string;
    postLogoutRedirectUri?: string;
    skipConsent?: boolean;
  } = {},
): Promise<SeededClient> {
  const redirectUri = overrides.redirectUri ?? "https://rp.example.com/callback";
  const postLogoutRedirectUri = overrides.postLogoutRedirectUri ?? "https://rp.example.com/logged-out";

  // Better Auth 1.7.29 的 adminCreateOAuthClient 内部通过 assertClientPrivileges 要求有效会话 headers
  clientSeedSeq += 1;
  const admin = await registerVerifyAndSignIn(env, {
    email: `seed-admin-${clientSeedSeq}-${Date.now()}@example.com`,
    password: "SeedAdminPassword#2026!",
    name: "Seed Admin",
  });

  const auth = createAuth(env);
  const created = await auth.api.adminCreateOAuthClient({
    headers: new Headers({
      cookie: admin.jar.header(),
      origin: IDP_ORIGIN,
      "cf-connecting-ip": "198.51.100.10",
    }),
    body: {
      name: overrides.name ?? "Reference RP",
      redirect_uris: [redirectUri],
      post_logout_redirect_uris: [postLogoutRedirectUri],
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "client_secret_basic",
      scope: "openid profile email",
      skip_consent: overrides.skipConsent ?? true,
      enable_end_session: true,
    } as never,
  });

  const clientId = (created as { client_id: string }).client_id;
  const clientSecret = (created as { client_secret: string }).client_secret;

  // 确认四字段直写到 D1，与 PRD/PLAN 口径一致
  await env.DB.prepare(
    `UPDATE "oauthClient"
     SET "subjectType" = 'pairwise',
         "enableEndSession" = 1,
         "skipConsent" = ?,
         "requirePKCE" = 1
     WHERE "clientId" = ?`,
  )
    .bind(overrides.skipConsent === false ? 0 : 1, clientId)
    .run();

  return { clientId, clientSecret, redirectUri, postLogoutRedirectUri };
}

export interface RegisteredUser {
  email: string;
  password: string;
  name: string;
  userId: string;
  jar: CookieJar;
}

/**
 * 走真实 Better Auth HTTP 端点完成：注册 -> 邮件 Sink 拦截验证链接 -> 邮箱验证 -> 登录拿 Cookie。
 */
export async function registerVerifyAndSignIn(
  baseEnv: Env,
  params: { email: string; password: string; name: string },
  existingJar?: CookieJar,
  pathPrefix = "",
): Promise<RegisteredUser> {
  const sink = createTestMailSink();
  const envWithMailer: Env = {
    ...baseEnv,
    MAILER: sink.mailer,
    PLATFORM_SIGNUP_ENABLED: baseEnv.PLATFORM_SIGNUP_ENABLED ?? "true",
  };
  const jar = existingJar ?? new CookieJar();
  const normalizedPrefix = pathPrefix ? pathPrefix.replace(/\/+$/, "") : "";

  const testIp = nextTestIp();

  // 1. 注册
  const signUpRes = await workerFetch(
    envWithMailer,
    `${normalizedPrefix}/sign-up/email`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": testIp },
      body: JSON.stringify(params),
    },
    jar,
  );
  if (signUpRes.status !== 200) {
    throw new Error(`sign-up failed (${signUpRes.status}): ${await signUpRes.text()}`);
  }
  const signUpBody = (await signUpRes.json()) as { user?: { id: string } };
  const userId = signUpBody.user?.id ?? "";

  // 2. 从邮件 sink 提取验证链接并完成验证
  const verifyMail = sink.lastFor(params.email);
  if (!verifyMail || verifyMail.template !== "verify_email") {
    throw new Error(`expected verify_email mail for ${params.email}`);
  }
  const verifyUrl = verifyMail.data.url;
  const verifyRes = await workerFetch(
    envWithMailer,
    verifyUrl,
    { method: "GET", headers: { "cf-connecting-ip": testIp } },
    jar,
  );
  if (verifyRes.status >= 400) {
    throw new Error(`verify-email failed (${verifyRes.status}): ${await verifyRes.text()}`);
  }

  // 3. 登录（如果 multiSession 需要额外账号，复用现有 jar）
  const signInRes = await workerFetch(
    envWithMailer,
    `${normalizedPrefix}/sign-in/email`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": testIp },
      body: JSON.stringify({ email: params.email, password: params.password }),
    },
    jar,
  );
  if (signInRes.status !== 200) {
    throw new Error(`sign-in failed (${signInRes.status}): ${await signInRes.text()}`);
  }

  return { ...params, userId, jar };
}
