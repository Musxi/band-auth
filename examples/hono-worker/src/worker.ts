import { Hono } from "hono";
import {
  authProxy,
  createHonoAuthMiddleware,
  mountHonoAuthRoutes,
  type HonoAppLike,
} from "@band-auth/hono";
import {
  BandAuthServerError,
  JwksCache,
  d1SessionStore,
  issueWidgetToken,
  memorySessionStore,
  verifyWebhook,
  type BandAuthServerConfig,
  type D1DatabaseLike,
  type ServerSessionRecord,
  type WebhookReplayStore,
  type WidgetScope,
} from "@band-auth/server";

export interface WorkerEnv {
  OIDC_ISSUER: string;
  OIDC_CLIENT_ID: string;
  OIDC_CLIENT_SECRET: string;
  APP_ORIGIN: string;
  COOKIE_SECRET: string;
  WEBHOOK_SECRET?: string;
  DB?: D1DatabaseLike;
}

interface WorkerVars {
  authSession: ServerSessionRecord | null;
}

const fallbackStore = memorySessionStore();
// 模块顶层复用共享 JWKS 缓存，保留 30s 防放大冷却窗口
const sharedJwks = new JwksCache();

const ALLOWED_WIDGET_SCOPES: ReadonlySet<WidgetScope> = new Set([
  "widgets:users:read",
  "widgets:users:manage",
  "widgets:claims:write",
]);

const webhookReplayMap = new Map<string, number>();
const webhookReplayStore: WebhookReplayStore = {
  has(id) {
    const exp = webhookReplayMap.get(id);
    if (!exp) return false;
    if (exp <= Date.now()) {
      webhookReplayMap.delete(id);
      return false;
    }
    return true;
  },
  add(id, ttlSec = 600) {
    const now = Date.now();
    for (const [k, exp] of webhookReplayMap) {
      if (exp <= now) webhookReplayMap.delete(k);
    }
    webhookReplayMap.set(id, now + ttlSec * 1000);
  },
};

function buildAuthConfig(env: WorkerEnv): BandAuthServerConfig {
  const origin = env.APP_ORIGIN.replace(/\/+$/u, "");
  return {
    issuer: env.OIDC_ISSUER,
    clientId: env.OIDC_CLIENT_ID,
    clientSecret: env.OIDC_CLIENT_SECRET,
    redirectUri: `${origin}/api/auth/callback`,
    postLogoutRedirectUri: `${origin}/`,
    cookieSecret: env.COOKIE_SECRET,
    basePath: "/api/auth",
    jwks: sharedJwks,
    sessionStore: env.DB ? d1SessionStore(env.DB) : fallbackStore,
    appendLoggedOutParam: true,
    slidingSession: { enabled: true },
  };
}

export function createWorkerApp() {
  const app = new Hono<{ Bindings: WorkerEnv; Variables: WorkerVars }>();

  // 1. 挂载 OIDC 5 路由（start / callback / logout / backchannel / session）
  app.all("/api/auth/*", (c) => {
    const subApp: HonoAppLike = {
      all: (_path, handler) => handler(c),
    };
    let res: Promise<Response> | Response = new Response("Not Found", { status: 404 });
    mountHonoAuthRoutes(
      {
        all(_path, handler) {
          res = handler(c);
          return subApp;
        },
      },
      buildAuthConfig(c.env),
      "/api/auth",
    );
    return res;
  });

  // 2. 同域反向代理（给跨根域嵌入组件使用时，将 /proxy/auth/* 转发至用户池域名）
  app.all("/proxy/auth/*", (c) =>
    authProxy({
      targetBaseUrl: c.env.OIDC_ISSUER,
      prefix: "/proxy/auth",
    })(c),
  );

  // 3. 为业务路由注入当前登录会话 c.get("authSession")
  app.use("/api/me", (c, next) =>
    createHonoAuthMiddleware(buildAuthConfig(c.env), "authSession")(c, next),
  );
  app.use("/api/me/*", (c, next) =>
    createHonoAuthMiddleware(buildAuthConfig(c.env), "authSession")(c, next),
  );

  app.get("/api/me", (c) => {
    const session = c.get("authSession");
    if (!session) {
      return c.json({ error: "unauthorized" }, 401);
    }
    return c.json({
      sub: session.sub,
      sid: session.sid,
      claims: session.claims,
    });
  });

  // 4. BFF 签发 15 分钟短期 Widget Token（校验同源并过滤允许的 scopes 白名单）
  app.post("/api/band-auth/widget-token", async (c) => {
    const reqUrl = new URL(c.req.url);
    const secFetchSite = c.req.header("sec-fetch-site")?.trim().toLowerCase();
    if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
      return c.json({ error: "csrf_forbidden", message: "拒绝跨站请求 Widget Token" }, 403);
    }
    const originHeader = c.req.header("origin")?.trim();
    if (originHeader && originHeader !== reqUrl.origin) {
      return c.json({ error: "csrf_forbidden", message: "请求 Origin 不匹配" }, 403);
    }

    const middleware = createHonoAuthMiddleware(buildAuthConfig(c.env), "authSession");
    let response: Response | null = null;
    await middleware(c, async () => {
      const session = c.get("authSession");
      if (!session) {
        response = c.json({ error: "unauthorized" }, 401);
        return;
      }
      const body = (await c.req.json().catch(() => ({}))) as { scopes?: unknown };
      const requested = Array.isArray(body.scopes) ? body.scopes : ["widgets:users:read"];
      const scopes = requested.filter(
        (s): s is WidgetScope => typeof s === "string" && ALLOWED_WIDGET_SCOPES.has(s as WidgetScope),
      );
      if (scopes.length === 0) {
        response = c.json({ error: "invalid_scope", message: "请求的 Widget scopes 不在允许范围内" }, 400);
        return;
      }

      const tokenResult = await issueWidgetToken(
        {
          baseUrl: c.env.OIDC_ISSUER,
          clientId: c.env.OIDC_CLIENT_ID,
          clientSecret: c.env.OIDC_CLIENT_SECRET,
        },
        {
          actorSub: session.sub,
          scopes,
        },
      );
      response = c.json(tokenResult);
    });
    return response ?? c.json({ error: "unauthorized" }, 401);
  });

  // 5. Standard Webhooks 入站验签（带 TTL 防重放示例）
  app.post("/api/webhooks/band-auth", async (c) => {
    const secret = c.env.WEBHOOK_SECRET;
    if (!secret) {
      return c.json({ error: "webhook_secret_missing" }, 500);
    }
    const rawBody = await c.req.text();
    try {
      const event = await verifyWebhook(c.req.raw, rawBody, secret, {
        replayStore: webhookReplayStore,
      });
      return c.json({ ok: true, id: event.id, payload: event.payload });
    } catch (err) {
      const status = err instanceof BandAuthServerError ? err.status : 400;
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : "invalid_signature" },
        status,
      );
    }
  });

  return app;
}

export default createWorkerApp();
