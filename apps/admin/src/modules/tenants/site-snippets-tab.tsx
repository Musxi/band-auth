import { useMemo, useState } from "react";
import { Check, Code2, Copy, ShieldCheck } from "lucide-react";
import { Badge, Button } from "@idp/ui";
import type { SiteItem } from "@/lib/admin-auth";

export interface SiteSnippetsTabProps {
  site: SiteItem;
  /** 可选所属池 slug，默认 main */
  poolSlug?: string | null;
  /** 可选已激活自定义域名主机名 */
  customHostname?: string | null;
}

type SnippetKind = "hosted" | "modal" | "embedded" | "headless" | "astro";

interface SnippetEntry {
  tabLabel: string;
  badge?: string;
  title: string;
  desc: string;
  tip: string;
  installCmd: string;
  envTemplate: string;
  code: string;
}

function buildIssuerExample(
  site: SiteItem,
  poolSlug?: string | null,
  customHostname?: string | null,
): string {
  if (customHostname?.trim()) {
    return `https://${customHostname.trim()}`;
  }
  const host =
    typeof window !== "undefined" && window.location?.host
      ? window.location.host
      : "auth.example.com";
  const protocol =
    typeof window !== "undefined" && window.location?.protocol
      ? window.location.protocol
      : "https:";
  const poolPart = poolSlug && poolSlug !== "main" ? `/${poolSlug}` : "";
  return `${protocol}//${host}/t/${site.tenantSlug}${poolPart}`;
}

function resolveOriginFromRedirect(redirectUri: string): string {
  try {
    return new URL(redirectUri).origin;
  } catch {
    return "https://app.example.com";
  }
}

export function SiteSnippetsTab({
  site,
  poolSlug,
  customHostname,
}: SiteSnippetsTabProps) {
  const [kind, setKind] = useState<SnippetKind>(() =>
    site.loginUiMode === "embedded"
      ? "embedded"
      : site.loginUiMode === "custom"
        ? "headless"
        : "hosted",
  );
  const [copied, setCopied] = useState(false);
  const [copiedSetup, setCopiedSetup] = useState(false);

  const issuer = useMemo(
    () => buildIssuerExample(site, poolSlug, customHostname),
    [site, poolSlug, customHostname],
  );
  const redirectUri = site.redirectUris[0] ?? "https://app.example.com/api/auth/callback";
  const appOrigin = useMemo(() => resolveOriginFromRedirect(redirectUri), [redirectUri]);

  const snippets: Record<SnippetKind, SnippetEntry> = useMemo(
    () => ({
      hosted: {
        tabLabel: "① 白标托管直跳",
        badge: "管理台/SaaS 推荐",
        title: "形态 ①：白标托管直跳（@band-auth/server + 302 零中转）",
        desc: "适合打开即登录的 SaaS 控制台与标准 OIDC 站点。服务端一行挂载 5 个标准路由，未登录访问受保护路径直接 302 跳转托管白标页（严禁自画二次点击中转卡）。",
        tip: "始终以 ID Token 的 claims.sub 作为本地业务用户主键，并配合 appendLoggedOutParam 防登出后立即回跳。",
        installCmd: [
          "# 1. 安装服务端 SDK 与适配器（React / JS 前端零安装）",
          "pnpm add @band-auth/server @band-auth/hono hono",
          "# 若使用 Cloudflare D1 持久化会话与 Back-Channel jti 去重：",
          "npx wrangler d1 execute <DB_NAME> --file=node_modules/@band-auth/server/sql/session-store.sql",
        ].join("\n"),
        envTemplate: [
          "# 2. 服务端 .env（COOKIE_SECRET 可用 openssl rand -base64 32 生成）",
          `APP_ORIGIN=${appOrigin}`,
          `OIDC_ISSUER=${issuer}`,
          `OIDC_CLIENT_ID=${site.clientId}`,
          "OIDC_CLIENT_SECRET=<请在创建或轮换密钥时保存>",
          "COOKIE_SECRET=<openssl rand -base64 32>",
          "",
          "# 3. 上线前一键只读自检（18 项 OIDC / 白标 / Bootstrap / Favicon）",
          `npx band-auth-selfcheck --issuer "${issuer}" --client-id "${site.clientId}" --redirect-uri "${redirectUri}"`,
        ].join("\n"),
        code: `import { Hono } from "hono";
import { createBandAuthHandlers } from "@band-auth/server";
import { createHonoAuthMiddleware, mountHonoAuthRoutes } from "@band-auth/hono";

const auth = createBandAuthHandlers({
  issuer: "${issuer}",
  clientId: "${site.clientId}",
  clientSecret: process.env.OIDC_CLIENT_SECRET!,
  redirectUri: "${redirectUri}",
  cookieSecret: process.env.COOKIE_SECRET!, // >= 32 字符随机密钥
  postLogoutRedirectUri: "${appOrigin}/?logged_out=1",
  appendLoggedOutParam: true,
  slidingSession: { enabled: true }, // Idle + Absolute 滑动续期
});

const app = new Hono();

// 1. 一行挂载 /api/auth/{start,callback,logout,backchannel,session}
mountHonoAuthRoutes(app, auth, "/api/auth");

// 2. 受保护路由未登录时首字节 302 直跳托管页，已登录自动透传滑动续期 Set-Cookie
app.use(
  "*",
  createHonoAuthMiddleware(auth, {
    protectedPaths: ["/dashboard", "/settings"],
    loginPath: "/api/auth/start",
  }),
);

// 3. 业务路由读取已验签会话（始终用 user.sub 做业务用户主键）
app.get("/api/me", async (c) => {
  const session = await auth.getSession(c.req.raw);
  if (!session) return c.json({ error: "unauthorized" }, 401);
  return c.json({ sub: session.sub, user: session.claims });
});`,
      },
      modal: {
        tabLabel: "② 站内弹窗 Modal",
        badge: "公开内容站推荐",
        title: "形态 ②：站内弹窗 <SignInModal /> + 顶栏 <AuthHeaderSlot />",
        desc: "适合公开资讯、社区与内容站。点击登录原地打开弹窗，认证后通过无 iframe JSON OIDC 换票桥签发同域 HttpOnly 会话 Cookie，不刷新页面、不丢滚动位置与表单草稿。",
        tip: `请在「基础与密钥」的允许跨域 Origin 中添加 ${appOrigin}，并在服务端挂载 @band-auth/server（已内置 ?format=json 换票）。`,
        installCmd: [
          "# 1. 安装前端组件（React >= 18，Next.js 原生兼容 \"use client\"）与服务端 BFF",
          "pnpm add @band-auth/react @band-auth/server @band-auth/hono hono",
          "# 若使用 Cloudflare D1 持久化会话：",
          "npx wrangler d1 execute <DB_NAME> --file=node_modules/@band-auth/server/sql/session-store.sql",
        ].join("\n"),
        envTemplate: [
          "# 2. 服务端与前端 .env（COOKIE_SECRET 可用 openssl rand -base64 32 生成）",
          `APP_ORIGIN=${appOrigin}`,
          `OIDC_ISSUER=${issuer}`,
          `OIDC_CLIENT_ID=${site.clientId}`,
          "OIDC_CLIENT_SECRET=<请在创建或轮换密钥时保存>",
          "COOKIE_SECRET=<openssl rand -base64 32>",
          `VITE_OIDC_BASE_URL=${issuer}`,
          `VITE_OIDC_CLIENT_ID=${site.clientId}`,
          "",
          "# 3. 含 CORS OPTIONS 预检的一键自检（18 项指标）",
          `npx band-auth-selfcheck --issuer "${issuer}" --client-id "${site.clientId}" --redirect-uri "${redirectUri}" --origin "${appOrigin}"`,
        ].join("\n"),
        code: `import { useState } from "react";
import {
  AuthHeaderSlot,
  BandAuthProvider,
  SessionExpiredModal,
  SignInModal,
  useSession,
} from "@band-auth/react";
import "@band-auth/react/styles.css";

function TopNavbar({ onOpenLogin }: { onOpenLogin: () => void }) {
  const { loaded, isAuthenticated, user } = useSession();

  return (
    <header className="flex h-14 items-center justify-between border-b px-4">
      <span className="font-semibold">站点首页</span>
      {/* 固定占位槽：避免登录态探测期间顶栏发生高度或横向抖动 */}
      <AuthHeaderSlot
        loading={!loaded}
        authenticated={isAuthenticated}
        signedInFallback={<span>{user?.name || user?.email}</span>}
        signedOutFallback={
          <button type="button" onClick={onOpenLogin}>
            登录
          </button>
        }
      />
    </header>
  );
}

export function App() {
  const [loginOpen, setLoginOpen] = useState(false);

  return (
    <BandAuthProvider baseUrl="${issuer}" clientId="${site.clientId}">
      <TopNavbar onOpenLogin={() => setLoginOpen(true)} />

      {/* 站内弹窗：完成认证后自动串联 /api/auth/start?format=json -> continue -> /callback?format=json */}
      <SignInModal
        open={loginOpen}
        onOpenChange={setLoginOpen}
        bffBasePath="/api/auth"
        onSuccess={() => {
          setLoginOpen(false);
          // 原地刷新本地业务会话状态，无需整页 reload
        }}
      />

      {/* 会话过期保护：保住正在编辑的长表单草稿并幂等恢复 */}
      <SessionExpiredModal bffBasePath="/api/auth" />
    </BandAuthProvider>
  );
}`,
      },
      embedded: {
        tabLabel: "③ 站内嵌入 <SignIn />",
        title: "形态 ③：站内嵌入 <SignIn /> + JSON 换票桥",
        desc: "适合希望地址栏停留在业务站内的同根域独立登录页，自动应用三层白标主题与加载预设，并可配合 completeSilentOidcBridge 建立本地 BFF 会话。",
        tip: "支持托管 OAuth 回跳（oauthQuery）与无刷新 BFF JSON 换票两种结束方式。",
        installCmd: [
          "# 1. 安装前端组件（React >= 18，内置 .band-auth 样式隔离）与服务端 BFF",
          "pnpm add @band-auth/react @band-auth/server @band-auth/hono hono",
          "# 若使用 Cloudflare D1 持久化会话：",
          "npx wrangler d1 execute <DB_NAME> --file=node_modules/@band-auth/server/sql/session-store.sql",
        ].join("\n"),
        envTemplate: [
          "# 2. 服务端与前端 .env（COOKIE_SECRET 可用 openssl rand -base64 32 生成）",
          `APP_ORIGIN=${appOrigin}`,
          `OIDC_ISSUER=${issuer}`,
          `OIDC_CLIENT_ID=${site.clientId}`,
          "OIDC_CLIENT_SECRET=<请在创建或轮换密钥时保存>",
          "COOKIE_SECRET=<openssl rand -base64 32>",
          `VITE_OIDC_BASE_URL=${issuer}`,
          `VITE_OIDC_CLIENT_ID=${site.clientId}`,
          "",
          "# 3. 含 CORS OPTIONS 预检的一键自检（18 项指标）",
          `npx band-auth-selfcheck --issuer "${issuer}" --client-id "${site.clientId}" --redirect-uri "${redirectUri}" --origin "${appOrigin}"`,
        ].join("\n"),
        code: `import {
  BandAuthProvider,
  SignIn,
  UserButton,
  UserProfile,
  completeSilentOidcBridge,
  useBandAuth,
  useSession,
} from "@band-auth/react";
import "@band-auth/react/styles.css";

function AuthArea() {
  const { client } = useBandAuth();
  const { isAuthenticated, user } = useSession();
  const oauthQuery = new URLSearchParams(window.location.search).get("oauth_query") ?? undefined;

  if (!isAuthenticated) {
    return (
      <SignIn
        oauthQuery={oauthQuery}
        onSuccess={async ({ redirectUrl }) => {
          if (redirectUrl) {
            window.location.assign(redirectUrl);
            return;
          }
          // 无 oauthQuery 时走同域 BFF JSON 换票桥签发 HttpOnly 会话
          const bridged = await completeSilentOidcBridge({
            client,
            bffBasePath: "/api/auth",
            returnTo: "/",
          });
          if (bridged.ok) window.location.assign(bridged.returnTo || "/");
        }}
      />
    );
  }

  return (
    <div>
      <UserButton showEmail />
      <p>当前用户：{user?.name || user?.email}</p>
      <UserProfile />
    </div>
  );
}

export function App() {
  return (
    <BandAuthProvider baseUrl="${issuer}" clientId="${site.clientId}">
      <AuthArea />
    </BandAuthProvider>
  );
}`,
      },
      headless: {
        tabLabel: "④ Headless + 反代",
        title: "形态 ④：Headless 自建 @band-auth/js + 同域反代",
        desc: "100% 自控 DOM 与交互流程；若业务站与认证域跨根域部署，请通过同域 /api/auth/* 反代规避 Safari ITP 第三方 Cookie 限制。",
        tip: "开启 authProxy 的 rewriteOrigin: true，可自动改写上游 Origin 与响应 Set-Cookie。",
        installCmd: [
          "# 1. 安装 Headless 客户端与同域反代（如需本地 BFF 会话再加 @band-auth/server）",
          "pnpm add @band-auth/js @band-auth/hono hono",
        ].join("\n"),
        envTemplate: [
          "# 2. 环境变量（跨根域建议走同域 /api/auth/* 反代规避 Safari ITP）",
          `APP_ORIGIN=${appOrigin}`,
          `OIDC_ISSUER=${issuer}`,
          `OIDC_CLIENT_ID=${site.clientId}`,
          `VITE_IDP_BASE_URL=${issuer}`,
          `VITE_IDP_CLIENT_ID=${site.clientId}`,
          "",
          "# 3. 含 CORS OPTIONS 预检的一键自检（18 项指标）",
          `npx band-auth-selfcheck --issuer "${issuer}" --client-id "${site.clientId}" --redirect-uri "${redirectUri}" --origin "${appOrigin}"`,
        ].join("\n"),
        code: `// 1. 浏览器侧：使用 @band-auth/js 调用同域反代前缀（或直接指向认证域）
import { createBandAuthClient } from "@band-auth/js";

const bandAuth = createBandAuthClient({
  baseUrl: "/api/auth",
  clientId: "${site.clientId}",
});

export async function loginWithPassword(email: string, password: string) {
  const res = await bandAuth.signInWithEmail({ email, password });
  if (res.twoFactorRedirect) {
    // 展示二步验证输入并调用 bandAuth.verifyTotp({ code })
    return { step: "totp" as const };
  }
  const oauthQuery = new URLSearchParams(window.location.search).get("oauth_query");
  if (oauthQuery) {
    // 仅来自 IdP 302 重定向的已签名 oauth_query 可传给 continueOAuthAuthorization（切勿传 /start?format=json 的未签名串）
    const next = await bandAuth.continueOAuthAuthorization(oauthQuery);
    if (next.url) window.location.assign(next.url);
  }
  return { step: "done" as const };
}

// 2. 服务端侧（Hono / Workers）：同域反代认证请求（解决跨根域 ITP）
import { Hono } from "hono";
import { authProxy } from "@band-auth/hono";

const app = new Hono();
app.all(
  "/api/auth/*",
  authProxy({
    targetBaseUrl: "${issuer}",
    prefix: "/api/auth",
    rewriteOrigin: true,
  }),
);`,
      },
      astro: {
        tabLabel: "⑤ Astro 无 React",
        badge: "Astro 5 推荐",
        title: "形态 ⑤：Astro 5 零 React 宿主 + @band-auth/web 按需弹窗",
        desc: "适合 Astro SSR 站点：服务端用 @band-auth/astro 挂载 OIDC/BFF 路由并注入安全初始会话，浏览器端只加载 @band-auth/web 的 Web Component，React 运行时仅在首次打开弹窗时按需拉取。",
        tip: `无需给宿主安装 React；请在「基础与密钥」的允许跨域 Origin 中添加 ${appOrigin}（跨根域部署请用同域反代或托管跳转），并在 Astro 配置中保持 @band-auth/web 为 SSR external。`,
        installCmd: [
          "# 1. 安装 Astro 适配器、服务端 BFF 与 Web Component（宿主无需 React）",
          "pnpm add astro @astrojs/cloudflare @band-auth/astro @band-auth/server @band-auth/web",
          "# 若使用 Cloudflare D1 持久化会话：",
          "npx wrangler d1 execute <DB_NAME> --file=node_modules/@band-auth/server/sql/session-store.sql",
        ].join("\n"),
        envTemplate: [
          "# 2. 服务端与前端 .env（COOKIE_SECRET 可用 openssl rand -base64 32 生成）",
          `APP_ORIGIN=${appOrigin}`,
          `AUTH_BASE_URL=${issuer}`,
          `OIDC_ISSUER=${issuer}`,
          `OIDC_CLIENT_ID=${site.clientId}`,
          "OIDC_CLIENT_SECRET=<请在创建或轮换密钥时保存>",
          "COOKIE_SECRET=<openssl rand -base64 32>",
          "",
          "# 3. Astro BFF 契约自检（session / start?format=json / logout / 同源与白标）",
          `npx band-auth-selfcheck --issuer "${issuer}" --astro-bff "${appOrigin}/api/auth"`,
        ].join("\n"),
        code: `// 1. 服务端：src/lib/auth.ts（@band-auth/server + 过期/滑动续期由加密 HttpOnly Cookie 管理）
import { createBandAuthHandlers } from "@band-auth/server";

export const auth = createBandAuthHandlers({
  issuer: "${issuer}",
  clientId: "${site.clientId}",
  clientSecret: process.env.OIDC_CLIENT_SECRET!,
  redirectUri: "${appOrigin}/api/auth/callback",
  postLogoutRedirectUri: "${appOrigin}/",
  cookieSecret: process.env.COOKIE_SECRET!, // >= 32 字符随机密钥
  basePath: "/api/auth",
  appendLoggedOutParam: true,
  slidingSession: { enabled: true },
});

// 2. API Route：src/pages/api/auth/[...bandauth].ts（JSON 换票桥使用 ?format=json）
import { createAstroAuthRoutes } from "@band-auth/astro";
export const { GET, POST, ALL } = createAstroAuthRoutes(auth);

// 3. Middleware：src/middleware.ts（校验 Cookie、写入 locals.authSession、保护路由 302 直达）
import { createAstroAuthMiddleware } from "@band-auth/astro";
export const onRequest = createAstroAuthMiddleware(auth, {
  protectedPaths: ["/dashboard"],
});

// 4. Astro 页面：SSR 注入品牌与安全初始会话（不含 token/verifier）
import { buildInitialSession } from "@band-auth/astro";
const initialSession = buildInitialSession(Astro.locals.authSession);
const branding = await fetch(\`\${import.meta.env.AUTH_BASE_URL}/api/platform/branding?client_id=${encodeURIComponent(site.clientId)}\`).then((r) => r.json());
// 页面内输出 <div id="auth-root"></div> 并注入 window.__BAND_AUTH_PAGE__ = { initialSession, branding }

// 5. 浏览器脚本（零 React 宿主，弹窗 chunk 首次打开时按需加载）
import { mountBandAuthModal } from "@band-auth/web";
const modal = mountBandAuthModal("#auth-root", {
  baseUrl: "${issuer}",
  bffBasePath: "/api/auth",
  clientId: "${site.clientId}",
  returnTo: window.location.pathname,
  initialBranding: window.__BAND_AUTH_PAGE__?.branding,
  initialSession: window.__BAND_AUTH_PAGE__?.initialSession,
});
document.getElementById("open-login")?.addEventListener("click", () => modal.open());`,
      },
    }),
    [appOrigin, issuer, redirectUri, site.clientId],
  );

  const active = snippets[kind];

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(active.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  async function handleCopySetup() {
    try {
      await navigator.clipboard.writeText(`${active.installCmd}\n\n${active.envTemplate}`);
      setCopiedSetup(true);
      setTimeout(() => setCopiedSetup(false), 2000);
    } catch {
      setCopiedSetup(false);
    }
  }

  return (
    <div className="space-y-3 text-xs">
      <div className="space-y-2 rounded-md border border-border bg-[var(--surface-header)] p-3">
        <div className="grid gap-2 sm:grid-cols-3">
          <div>
            <div className="text-xs text-muted-foreground">自动预填 Issuer</div>
            <div className="truncate font-mono text-xs text-foreground" title={issuer}>
              {issuer}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Client ID</div>
            <div className="truncate font-mono text-xs text-foreground" title={site.clientId}>
              {site.clientId}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Redirect URI</div>
            <div className="truncate font-mono text-xs text-foreground" title={redirectUri}>
              {redirectUri}
            </div>
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-md border border-[var(--status-warning)]/35 bg-[var(--status-warning-soft)] px-2.5 py-2 text-xs leading-relaxed text-foreground">
          <ShieldCheck
            className="mt-0.5 size-3.5 shrink-0 text-[var(--status-warning)]"
            aria-hidden="true"
          />
          <div>
            <span className="font-medium">安全基线（无 refresh_token）：</span>
            <span className="text-muted-foreground">
              平台出于高安全标准默认禁用 OIDC <code className="font-mono text-foreground">refresh_token</code>
              （请勿请求 <code className="font-mono text-foreground">offline_access</code>
              ），推荐直接使用下方{" "}
              <code className="font-mono text-foreground">@band-auth/server</code> 自动维护加密{" "}
              <code className="font-mono text-foreground">HttpOnly</code> 滑动会话 Cookie 并挂载
              Back-Channel Logout 实时踢下线。
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {(["hosted", "modal", "embedded", "headless", "astro"] as const).map((key) => {
            const entry = snippets[key];
            return (
              <Button
                key={key}
                type="button"
                size="sm"
                variant={kind === key ? "default" : "outline"}
                className="h-7 gap-1 px-2.5 text-xs"
                onClick={() => {
                  setKind(key);
                  setCopied(false);
                  setCopiedSetup(false);
                }}
              >
                <span>{entry.tabLabel}</span>
              </Button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2.5 rounded-md border border-border p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
              <Code2 className="size-3.5 text-primary" aria-hidden="true" />
              <span>{active.title}</span>
              {active.badge && <Badge variant="secondary">{active.badge}</Badge>}
            </div>
            <p className="text-xs text-muted-foreground">{active.desc}</p>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => void handleCopy()}>
            {copied ? (
              <>
                <Check className="mr-1 size-3.5 text-[var(--status-success)]" />
                已复制
              </>
            ) : (
              <>
                <Copy className="mr-1 size-3.5" />
                复制代码
              </>
            )}
          </Button>
        </div>

        <div className="rounded border border-border/70 bg-[var(--surface-header)] px-2.5 py-1.5 text-xs text-muted-foreground">
          {active.tip}
        </div>

        <div className="space-y-2 rounded-md border border-border/80 bg-[var(--surface-header)] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-foreground">
              1. 安装与建表命令 · 2. .env 环境变量与自检命令
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-[11px]"
              onClick={() => void handleCopySetup()}
            >
              {copiedSetup ? (
                <>
                  <Check className="mr-1 size-3 text-[var(--status-success)]" />
                  已复制环境命令
                </>
              ) : (
                <>
                  <Copy className="mr-1 size-3" />
                  复制安装与 .env
                </>
              )}
            </Button>
          </div>
          <pre className="max-h-[210px] overflow-auto rounded border border-border/60 bg-background/60 p-2 font-mono text-[11px] leading-relaxed text-foreground">
            <code>{`${active.installCmd}\n\n${active.envTemplate}`}</code>
          </pre>
        </div>

        <pre className="max-h-[380px] overflow-auto rounded-md border border-border bg-[var(--surface-header)] p-3 font-mono text-xs leading-relaxed text-foreground">
          <code>{active.code}</code>
        </pre>
      </div>
    </div>
  );
}
