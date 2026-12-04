import { useMemo, useState } from "react";
import {
  AccountView,
  BandAuthProvider,
  SignIn,
  SignUp,
  UserButton,
  useBranding,
  useSession,
  type BandAuthTransport,
} from "@band-auth/react";
import { UsersManagement } from "@band-auth/react/admin";

const IDP_BASE_URL =
  import.meta.env.VITE_IDP_BASE_URL || "https://auth.example.com";
const IDP_CLIENT_ID =
  import.meta.env.VITE_IDP_CLIENT_ID || "cs_live_app_demo";
const WIDGET_TOKEN_ENDPOINT =
  import.meta.env.VITE_WIDGET_TOKEN_ENDPOINT || "/api/band-auth/widget-token";

type ActiveTab = "account" | "admin-widget";
type AuthView = "signIn" | "signUp";

function isSafeHttpRedirectUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw, window.location.origin);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * 向接入方自己的 BFF 接口申请 15 分钟短期 Widget Token（服务端使用 issueWidgetToken）。
 * 401 `widget_token_expired` 时由 SDK 自动重新调用 getToken 并重试 1 次。
 */
async function fetchWidgetToken(): Promise<string> {
  const res = await fetch(WIDGET_TOKEN_ENDPOINT, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      scopes: ["widgets:users:read", "widgets:users:manage", "widgets:claims:write"],
    }),
  });
  if (!res.ok) {
    throw new Error(`获取 Widget Token 失败 (${res.status})`);
  }
  const data = (await res.json()) as { token?: string };
  if (!data.token) {
    throw new Error("Widget Token 响应缺少 token 字段");
  }
  return data.token;
}

function EmbeddedAccountPortal() {
  const { loaded, isAuthenticated, user } = useSession();
  const branding = useBranding();
  const [tab, setTab] = useState<ActiveTab>("account");
  const [authView, setAuthView] = useState<AuthView>("signIn");

  const oauthQuery = useMemo(
    () =>
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("oauth_query") ?? undefined
        : undefined,
    [],
  );

  const widgetTransport = useMemo<BandAuthTransport>(
    () => ({
      kind: "widget",
      baseUrl: IDP_BASE_URL,
      getToken: fetchWidgetToken,
    }),
    [],
  );

  return (
    <div style={{ maxWidth: 960, margin: "32px auto", padding: "0 16px" }}>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 16,
          paddingBottom: 16,
          marginBottom: 24,
          borderBottom: "1px solid #e5e7eb",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          {branding.logoUrl && (
            <img
              src={branding.logoUrl}
              alt={branding.brandName}
              style={{ height: 28, objectFit: "contain" }}
            />
          )}
          <strong>{branding.brandName}</strong>
          <nav style={{ display: "flex", gap: 8, marginLeft: 12 }}>
            <button
              type="button"
              onClick={() => setTab("account")}
              style={{
                padding: "6px 12px",
                borderRadius: 6,
                border: "1px solid #d1d5db",
                background: tab === "account" ? "#111827" : "#ffffff",
                color: tab === "account" ? "#ffffff" : "#111827",
                cursor: "pointer",
              }}
            >
              C 端账户中心
            </button>
            <button
              type="button"
              onClick={() => setTab("admin-widget")}
              style={{
                padding: "6px 12px",
                borderRadius: 6,
                border: "1px solid #d1d5db",
                background: tab === "admin-widget" ? "#111827" : "#ffffff",
                color: tab === "admin-widget" ? "#ffffff" : "#111827",
                cursor: "pointer",
              }}
            >
              B 端用户管理 Widget
            </button>
          </nav>
        </div>

        <UserButton
          showEmail
          onProfileClick={() => setTab("account")}
          onSignInClick={() => {
            setTab("account");
            setAuthView("signIn");
          }}
        />
      </header>

      {tab === "admin-widget" ? (
        <section>
          <p style={{ marginBottom: 12, fontSize: 13, color: "#4b5563" }}>
            当前页签使用 <code>transport=&#123;&#123; kind: "widget", baseUrl, getToken &#125;&#125;</code>{" "}
            嵌入 <code>&lt;UsersManagement /&gt;</code>，通过 BFF 颁发的短期 Widget Token 治理当前应用所属用户池。
          </p>
          <BandAuthProvider
            transport={widgetTransport}
            autoLoad={false}
            appearance={{ variables: { borderRadius: "8px" } }}
          >
            <UsersManagement
              transport={widgetTransport}
              allowImpersonate={false}
            />
          </BandAuthProvider>
        </section>
      ) : !loaded ? (
        <p>正在加载会话状态…</p>
      ) : isAuthenticated && user ? (
        <section>
          <p style={{ marginBottom: 16, fontSize: 14 }}>
            当前登录用户（<code>transport.kind = "session"</code>）：
            <strong>{user.name || user.email}</strong>
          </p>
          <AccountView />
        </section>
      ) : authView === "signUp" ? (
        <SignUp
          onSignInClick={() => setAuthView("signIn")}
          onSuccess={() => setAuthView("signIn")}
        />
      ) : (
        <SignIn
          oauthQuery={oauthQuery}
          onSignUpClick={() => setAuthView("signUp")}
          onSuccess={(payload) => {
            if (payload.redirectUrl && isSafeHttpRedirectUrl(payload.redirectUrl)) {
              window.location.assign(payload.redirectUrl);
            }
          }}
        />
      )}
    </div>
  );
}

export default function App() {
  const sessionTransport = useMemo<BandAuthTransport>(
    () => ({
      kind: "session",
      baseUrl: IDP_BASE_URL,
      clientId: IDP_CLIENT_ID,
    }),
    [],
  );

  return (
    <BandAuthProvider
      transport={sessionTransport}
      appearance={{
        variables: {
          borderRadius: "8px",
        },
      }}
    >
      <EmbeddedAccountPortal />
    </BandAuthProvider>
  );
}
