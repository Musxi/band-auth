import { Hono } from "hono";
import {
  authProxy,
  createHonoAuthMiddleware,
  mountHonoAuthRoutes,
  type HonoAppLike,
} from "@band-auth/hono";
import {
  d1SessionStore,
  issueWidgetToken,
  memorySessionStore,
  verifyWebhook,
  type BandAuthServerConfig,
  type D1DatabaseLike,
  type ServerSessionRecord,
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
    sessionStore: env.DB ? d1SessionStore(env.DB) : fallbackStore,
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
  app.use("/api/me/*", async (c, next) => {
    const middleware = createHonoAuthMiddleware(buildAuthConfig(c.env), "authSession");
    return middleware(c, next);
  });

  app.get("/api/me", async (c, next) => {
    const middleware = createHonoAuthMiddleware(buildAuthConfig(c.env), "authSession");
    let sessionPayload: Response | undefined;
    await middleware(c, async () => {
      await next();
      const session = c.get("authSession");
      if (!session) {
        sessionPayload = c.json({ error: "unauthorized" }, 401);
        return;
      }
      sessionPayload = c.json({
        sub: session.sub,
        sid: session.sid,
        claims: session.claims,
      });
    });
    return sessionPayload ?? c.json({ error: "unauthorized" }, 401);
  });

  // 4. BFF 签发 15 分钟短期 Widget Token（供前端 @band-auth/react/admin 的 widget 传输使用）
  app.post("/api/band-auth/widget-token", async (c) => {
    const middleware = createHonoAuthMiddleware(buildAuthConfig(c.env), "authSession");
    let response: Response | null = null;
    await middleware(c, async () => {
      const session = c.get("authSession");
      if (!session) {
        response = c.json({ error: "unauthorized" }, 401);
        return;
      }
      const body = (await c.req.json().catch(() => ({}))) as { scopes?: WidgetScope[] };
      const tokenResult = await issueWidgetToken(
        {
          baseUrl: c.env.OIDC_ISSUER,
          clientId: c.env.OIDC_CLIENT_ID,
          clientSecret: c.env.OIDC_CLIENT_SECRET,
        },
        {
          actorSub: session.sub,
          scopes: body.scopes ?? ["widgets:users:read"],
        },
      );
      response = c.json(tokenResult);
    });
    return response ?? c.json({ error: "unauthorized" }, 401);
  });

  // 5. Standard Webhooks 入站验签
  app.post("/api/webhooks/band-auth", async (c) => {
    const secret = c.env.WEBHOOK_SECRET;
    if (!secret) {
      return c.json({ error: "webhook_secret_missing" }, 500);
    }
    const rawBody = await c.req.text();
    try {
      const event = await verifyWebhook(c.req.raw, rawBody, secret);
      return c.json({ ok: true, id: event.id, payload: event.payload });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : "invalid_signature" },
        400,
      );
    }
  });

  return app;
}

export default createWorkerApp();
