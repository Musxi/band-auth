import { useMemo, useState } from "react";
import { Check, Code2, Copy } from "lucide-react";
import { Button } from "@idp/ui";
import type { SiteItem } from "@/lib/admin-auth";

export interface SiteSnippetsTabProps {
  site: SiteItem;
  /** 可选所属池 slug，默认 main */
  poolSlug?: string | null;
  /** 可选已激活自定义域名主机名 */
  customHostname?: string | null;
}

type SnippetKind = "hosted" | "react" | "headless";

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

export function SiteSnippetsTab({
  site,
  poolSlug,
  customHostname,
}: SiteSnippetsTabProps) {
  const [kind, setKind] = useState<SnippetKind>(() =>
    site.loginUiMode === "embedded"
      ? "react"
      : site.loginUiMode === "custom"
        ? "headless"
        : "hosted",
  );
  const [copied, setCopied] = useState(false);

  const issuer = useMemo(
    () => buildIssuerExample(site, poolSlug, customHostname),
    [site, poolSlug, customHostname],
  );
  const redirectUri = site.redirectUris[0] ?? "https://app.example.com/api/auth/oidc/callback";

  const snippets: Record<SnippetKind, { title: string; desc: string; code: string }> = useMemo(
    () => ({
      hosted: {
        title: "档位 ①：托管登录页 + @band-auth/oidc-client",
        desc: "零 UI 维护成本，服务端 4 个标准路由即可完成 PKCE + ID Token 验签与 Back-Channel Logout。",
        code: `import {
  JwksCache,
  buildAuthorizationUrl,
  createPkcePair,
  exchangeCode,
  randomToken,
  verifyIdToken,
} from "@band-auth/oidc-client";

const oidcConfig = {
  issuer: "${issuer}",
  clientId: "${site.clientId}",
  clientSecret: process.env.OIDC_CLIENT_SECRET!,
  redirectUri: "${redirectUri}",
};

const jwks = new JwksCache();

// 发起登录：生成 PKCE & state/nonce 并重定向至托管授权页
export async function startLogin() {
  const { verifier, challenge } = await createPkcePair();
  const state = randomToken();
  const nonce = randomToken();
  // TODO: 将 { verifier, nonce } 存入一次性会话存储
  return buildAuthorizationUrl(oidcConfig, { state, nonce, codeChallenge: challenge });
}

// 回调换票与验签（始终使用 claims.sub 作为本地用户主键）
export async function handleCallback(code: string, expectedNonce: string, verifier: string) {
  const tokens = await exchangeCode(oidcConfig, { code, codeVerifier: verifier });
  return verifyIdToken(tokens.idToken, {
    issuer: oidcConfig.issuer,
    clientId: oidcConfig.clientId,
    nonce: expectedNonce,
    jwks,
  });
}`,
      },
      react: {
        title: "档位 ②：@band-auth/react 组件嵌入",
        desc: "在业务站点内嵌开箱即用的 <SignIn />、<UserButton /> 与 <UserProfile />，自动应用三层白标主题。",
        code: `import { BandAuthProvider, SignIn, UserButton, UserProfile, useSession } from "@band-auth/react";
import "@band-auth/react/styles.css";

function AuthArea() {
  const { isAuthenticated, user } = useSession();
  const oauthQuery = new URLSearchParams(window.location.search).get("oauth_query") ?? undefined;

  if (!isAuthenticated) {
    return (
      <SignIn
        oauthQuery={oauthQuery}
        onSuccess={({ redirectUrl }) => {
          if (redirectUrl) window.location.assign(redirectUrl);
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
        title: "档位 ③：@band-auth/js 自建 UI + Hono 同域反代",
        desc: "完全自控 DOM 与交互，登录后通过 continueOAuthAuthorization 续接 OIDC 授权码回调；跨根域建议配合 /api/auth/* 反代。",
        code: `import { createBandAuthClient } from "@band-auth/js";

// 1. 浏览器侧自建表单（直连认证域或同域反代 /api/auth）
const bandAuth = createBandAuthClient({
  baseUrl: "${issuer}",
  clientId: "${site.clientId}",
});

export async function loginAndContinue(email: string, password: string) {
  const res = await bandAuth.signInWithEmail({ email, password });
  if (res.twoFactorRedirect) {
    // TODO: 展示 TOTP 输入框并调用 bandAuth.verifyTotp({ code })
    return;
  }
  const oauthQuery = new URLSearchParams(window.location.search).get("oauth_query");
  if (oauthQuery) {
    const next = await bandAuth.continueOAuthAuthorization(oauthQuery);
    if (next.url) window.location.assign(next.url);
  }
}

// 2. 跨根域同域反代（Hono / Workers 服务端示例）
// app.all("/api/auth/*", (c) => forwardTo("${issuer}", c.req));`,
      },
    }),
    [issuer, redirectUri, site.clientId],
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

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-[var(--surface-header)] p-2.5">
        <div>
          <div className="font-medium text-foreground">当前推荐 Issuer</div>
          <div className="font-mono text-xs text-muted-foreground">{issuer}</div>
        </div>
        <div className="flex items-center gap-1.5">
          {(
            [
              ["hosted", "托管 OIDC"],
              ["react", "@band-auth/react"],
              ["headless", "@band-auth/js 自建"],
            ] as const
          ).map(([key, label]) => (
            <Button
              key={key}
              type="button"
              size="sm"
              variant={kind === key ? "default" : "outline"}
              className="h-7 px-2.5 text-xs"
              onClick={() => {
                setKind(key);
                setCopied(false);
              }}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>

      <div className="space-y-2 rounded-md border border-border p-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 font-medium text-foreground">
              <Code2 className="size-3.5 text-primary" aria-hidden="true" />
              {active.title}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">{active.desc}</p>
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

        <pre className="max-h-[360px] overflow-auto rounded-md border border-border bg-[var(--surface-header)] p-3 font-mono text-xs leading-relaxed text-foreground">
          <code>{active.code}</code>
        </pre>
      </div>
    </div>
  );
}
