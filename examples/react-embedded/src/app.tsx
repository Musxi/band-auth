import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import {
  AccountView, AppShellSkeleton, AuthHeaderSlot, BandAuthProvider, SessionExpiredModal,
  SignIn, SignInModal, SignUp, UserButton, broadcastAuthLifecycleEvent, sanitizeNavigationUrl,
  useAuthLifecycleChannel, useBandAuth, useBranding, useSession,
  type BandAuthAppearance, type BandAuthProviderProps, type BandAuthTransport,
} from "@band-auth/react";
import { UsersManagement } from "@band-auth/react/admin";

const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
const HAS_LIVE_IDP = Boolean(env.VITE_IDP_BASE_URL?.trim());
const IDP_BASE_URL = env.VITE_IDP_BASE_URL || "https://auth.example.com";
const IDP_CLIENT_ID = env.VITE_IDP_CLIENT_ID || "cs_live_app_demo";
const WIDGET_TOKEN_ENDPOINT = env.VITE_WIDGET_TOKEN_ENDPOINT || "/api/band-auth/widget-token";

type ActiveTab = "article" | "account" | "admin";
type AuthView = "signIn" | "signUp";
type ThemePreset = "default" | "terminal";
type BrandDemoMode = "square-logo" | "zero-config" | "live";
interface BffState { loaded: boolean; authenticated: boolean; email: string | null; name: string | null }
interface DraftSnapshot { content: string; savedAt: string }

type DemoBranding = NonNullable<BandAuthProviderProps["initialBranding"]>;
type DemoLoginMethods = NonNullable<BandAuthProviderProps["initialLoginMethods"]>;

const DEMO_LOGIN_METHODS: DemoLoginMethods = {
  clientId: IDP_CLIENT_ID,
  siteName: "Demo Portal",
  appName: "Demo Portal",
  effectiveMethods: ["email_password", "email_otp", "social_google", "social_github"],
  anonymousEnabled: false,
  oneTapEnabled: false,
  lastLoginMethodEnabled: false,
  socialProviders: [
    { id: "google", label: "Google", methodKey: "social_google", configured: true, enabled: true },
    { id: "github", label: "GitHub", methodKey: "social_github", configured: true, enabled: true },
  ],
  wechat: { configured: false, enabled: false, fallbackEnabled: false },
  turnstile: { enabled: false, siteKey: null },
  otpExpiresInSec: 300,
  otpResendCooldownSec: 60,
};

function buildDemoBranding(mode: Exclude<BrandDemoMode, "live">): DemoBranding {
  if (mode === "zero-config") {
    return {
      mode: "custom_domain",
      tenantId: "t_demo_zero",
      tenantSlug: "acme-cloud",
      poolId: "p_demo",
      poolSlug: "main",
      signupEnabled: true,
      loginUiMode: "embedded",
      client: { clientId: IDP_CLIENT_ID, siteId: "s_zero", displayName: "Acme Cloud" },
      branding: {
        brandName: "Acme Cloud",
        logoUrl: null,
        darkLogoUrl: null,
        primaryColor: null,
        borderRadius: null,
        hidePlatformBrand: true,
        copy: {},
      },
    };
  }
  return {
    mode: "custom_domain",
    tenantId: "t_demo_logo",
    tenantSlug: "atlas-studio",
    poolId: "p_demo",
    poolSlug: "main",
    signupEnabled: true,
    loginUiMode: "embedded",
    client: { clientId: IDP_CLIENT_ID, siteId: "s_logo", displayName: "Atlas Studio" },
    branding: {
      brandName: "Atlas Studio",
      logoUrl: "/api/demo/brand-logo.svg",
      darkLogoUrl: "/api/demo/brand-logo-dark.svg",
      primaryColor: null,
      borderRadius: null,
      hidePlatformBrand: true,
      copy: {
        loginTitle: "登录 Atlas Studio",
        loginSubtitle: "登录后继续浏览深度专栏与会员内容",
      },
      legalLinks: {
        termsUrl: "https://example.com/terms",
        privacyUrl: "https://example.com/privacy",
      },
    },
  };
}

function readInitialBrandDemoMode(): BrandDemoMode {
  if (typeof window !== "undefined") {
    const param = new URLSearchParams(window.location.search).get("brand_demo");
    if (param === "square-logo" || param === "zero-config" || param === "live") return param;
  }
  return HAS_LIVE_IDP ? "live" : "square-logo";
}

const ARTICLE_SECTIONS = [
  {
    title: "一、公开内容站原地弹窗与无 iframe OIDC 换票桥",
    body: "资讯、文档与社区站允许游客匿名阅读长文章。若在用户滚动到文末编辑评论草稿时整页跳转至独立登录域名，会丢失页面 scrollY 位置并清空未保存输入。挂载 <SignInModal bffBasePath=\"/api/auth\" /> 后，认证完成会自动执行三步 JSON OIDC 换票桥（/api/auth/start?format=json -> /oauth2/authorize -> /api/auth/callback?format=json），零整页刷新种下 HttpOnly 同域会话 Cookie。",
  },
  {
    title: "二、内置 @band-auth/server 5 路由 BFF 与滑动续期",
    body: "接入方在自有 Vite、Node 或 Edge 服务端挂载 createBandAuthHandlers，即可获得 /start、/callback、/logout、/backchannel 与 /session 五个标准路由。开启 slidingSession 后，业务接口校验 auth.resolveSession(req) 会在会话临期时自动续期并透传 Set-Cookie，退出时自动追加 logged_out=1 防反弹参数。",
  },
  {
    title: "三、运行期 401 保草稿重验与幂等查询边界",
    body: "当服务端会话被撤销或过期时，点击「保存草稿（写操作）」会收到真实 401。页面广播 AUTH_SESSION_EXPIRED 唤起 <SessionExpiredModal />，完整保留 DOM 中的草稿原文与滚动位置；重验完成后仅自动重放显式注册的只读幂等查询 retryIdempotentQuery（GET /api/demo/draft），绝不盲目重放写请求。",
  },
  {
    title: "四、多标签页生命周期同步与主题变量隔离",
    body: "通过 BroadcastChannel(\"band-auth-lifecycle\") 与 useAuthLifecycleChannel，任一标签页登录、退出或切换账号后，其余同源标签页即时同步状态。BandAuthProvider 将 --idp-primary、--idp-radius 与暗黑模式变量限定在 .band-auth 容器作用域内，支持实时预览 8px 默认圆角与 2px 黑金终端风。",
  },
];

async function fetchWidgetToken(): Promise<string> {
  const res = await fetch(WIDGET_TOKEN_ENDPOINT, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ scopes: ["widgets:users:read", "widgets:users:manage", "widgets:claims:write"] }),
  });
  if (!res.ok) throw new Error(`获取 Widget Token 失败 (${res.status})`);
  const data = (await res.json()) as { token?: string };
  if (!data.token) throw new Error("Widget Token 响应缺少 token 字段");
  return data.token;
}

function EmbeddedDemoPortal({
  isDark, onToggleDark, themePreset, onTogglePreset, brandDemoMode, onToggleBrandDemo, modalOpen, setModalOpen, appearance,
}: {
  isDark: boolean; onToggleDark: () => void; themePreset: ThemePreset; onTogglePreset: () => void;
  brandDemoMode: BrandDemoMode; onToggleBrandDemo: () => void;
  modalOpen: boolean; setModalOpen: (open: boolean) => void; appearance: BandAuthAppearance;
}) {
  const auth = useBandAuth();
  const { loaded, isAuthenticated, user, refresh } = useSession();
  const branding = useBranding();

  const [tab, setTab] = useState<ActiveTab>("article");
  const [authView, setAuthView] = useState<AuthView>("signIn");
  const [previewSkeleton, setPreviewSkeleton] = useState(false);
  const [draftComment, setDraftComment] = useState(
    "测试草稿：滚动页面至 scrollY = 420 打开弹窗登录，或模拟 401 会话过期重验后，此处草稿原文与滚动位置均应完整保留。",
  );
  const [serverDraft, setServerDraft] = useState<DraftSnapshot | null>(null);
  const [draftFeedback, setDraftFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState<"save" | "expire" | null>(null);
  const [lifecycleLog, setLifecycleLog] = useState<string[]>([]);
  const [bffState, setBffState] = useState<BffState>({ loaded: false, authenticated: false, email: null, name: null });

  const appendLog = useCallback((text: string) => {
    setLifecycleLog((prev) => [`[${new Date().toLocaleTimeString()}] ${text}`, ...prev].slice(0, 8));
  }, []);

  const syncBffSession = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/session", { credentials: "include" });
      const data = (await res.json()) as { authenticated?: boolean; user?: { email?: string; name?: string } | null };
      setBffState({ loaded: true, authenticated: Boolean(data.authenticated), email: data.user?.email ?? null, name: data.user?.name ?? null });
    } catch {
      setBffState({ loaded: true, authenticated: false, email: null, name: null });
    }
  }, []);

  const refreshDraftPreview = useCallback(async () => {
    await syncBffSession();
    const res = await fetch("/api/demo/draft", { credentials: "include" });
    if (res.status === 401) {
      setBffState((prev) => ({ ...prev, loaded: true, authenticated: false }));
      setDraftFeedback({ kind: "err", text: "只读预览返回 401：BFF 会话未登录或已失效。" });
      return;
    }
    if (res.ok) {
      const data = (await res.json()) as { draft?: DraftSnapshot | null };
      setServerDraft(data.draft ?? null);
      setDraftFeedback({
        kind: "ok",
        text: data.draft ? `已刷新服务端草稿预览（保存于 ${data.draft.savedAt}）。` : "BFF 会话有效，服务端尚无已保存草稿。",
      });
    }
  }, [syncBffSession]);

  useEffect(() => { void syncBffSession(); }, [syncBffSession]);

  useAuthLifecycleChannel({
    onLogin: (evt) => { appendLog(`跨标签同步 ${evt.type}`); setModalOpen(false); void refresh(); void syncBffSession(); },
    onLogout: (evt) => { appendLog(`跨标签同步 ${evt.type}`); setServerDraft(null); void refresh(); void syncBffSession(); },
    onSessionExpired: (evt) => { appendLog(`跨标签同步 ${evt.type}`); void syncBffSession(); },
    onAccountSwitched: (evt) => { appendLog(`跨标签同步 ${evt.type}，重新加载`); window.location.reload(); },
  });

  const handleSaveDraft = async () => {
    setBusyAction("save");
    setDraftFeedback(null);
    try {
      const res = await fetch("/api/demo/draft", {
        method: "POST", credentials: "include", headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: draftComment }),
      });
      if (res.status === 401) {
        setBffState((prev) => ({ ...prev, loaded: true, authenticated: false }));
        setDraftFeedback({ kind: "err", text: "保存草稿返回 401：BFF 会话已过期，已冻结弹窗重验，草稿原文完整保留。" });
        appendLog("POST /api/demo/draft 返回 401，广播 AUTH_SESSION_EXPIRED");
        broadcastAuthLifecycleEvent({ type: "AUTH_SESSION_EXPIRED", reason: "draft_save_401" });
        return;
      }
      const data = (await res.json()) as { ok?: boolean; savedAt?: string; content?: string; message?: string };
      if (!res.ok || !data.ok) { setDraftFeedback({ kind: "err", text: data.message || `保存失败 (${res.status})` }); return; }
      setServerDraft({ content: data.content ?? draftComment, savedAt: data.savedAt ?? new Date().toISOString() });
      setDraftFeedback({ kind: "ok", text: `保存成功（${data.savedAt}），BFF 会话校验通过。` });
      appendLog("POST /api/demo/draft 200 保存成功");
    } finally { setBusyAction(null); }
  };

  const handleExpireBffSession = async () => {
    setBusyAction("expire");
    try {
      const res = await fetch("/api/demo/expire-session", { method: "POST", credentials: "include" });
      const data = (await res.json()) as { cleared?: number };
      setBffState((prev) => ({ ...prev, loaded: true, authenticated: false }));
      setDraftFeedback({ kind: "err", text: `已模拟清空 BFF 会话（清理 ${data.cleared ?? 0} 条），请点击「保存草稿（写操作）」触发真实 401。` });
      appendLog("POST /api/demo/expire-session 清空服务端 BFF 会话");
    } finally { setBusyAction(null); }
  };

  const handleFullSignOut = useCallback(async () => {
    await fetch("/api/auth/logout?format=json", { method: "POST", credentials: "include" }).catch(() => null);
    broadcastAuthLifecycleEvent("AUTH_LOGOUT");
    appendLog("已退出 BFF 会话并广播 AUTH_LOGOUT");
    setServerDraft(null);
    await syncBffSession();
  }, [appendLog, syncBffSession]);

  const oauthQuery = useMemo(
    () => (typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("oauth_query") ?? undefined : undefined),
    [],
  );
  const widgetTransport = useMemo<BandAuthTransport>(() => ({ kind: "widget", baseUrl: IDP_BASE_URL, getToken: fetchWidgetToken }), []);

  const radiusPx = themePreset === "terminal" ? "2px" : "8px";
  const accentColor = themePreset === "terminal" ? (isDark ? "#E5B32A" : "#8A5A00") : isDark ? "#14B8A6" : "#0F766E";
  const accentFg = themePreset === "terminal" ? (isDark ? "#0B1120" : "#FFFFFF") : isDark ? "#042F2E" : "#FFFFFF";
  const surfaceBg = isDark ? "#0E1525" : "#FFFFFF";
  const canvasBg = isDark ? "#070C17" : "#F3F5F9";
  const borderCol = isDark ? "#1E293B" : "#E2E7F0";
  const mutedText = isDark ? "#94A3B8" : "#475569";

  const cardCss: CSSProperties = { backgroundColor: surfaceBg, border: `1px solid ${borderCol}`, borderRadius: radiusPx, padding: 20 };
  const btnCss = (primary = false): CSSProperties => ({
    padding: "8px 14px", borderRadius: radiusPx, border: primary ? "none" : `1px solid ${borderCol}`,
    backgroundColor: primary ? accentColor : surfaceBg, color: primary ? accentFg : isDark ? "#F1F5F9" : "#0F172A",
    fontWeight: 600, fontSize: 13, cursor: "pointer",
  });

  return (
    <div style={{ minHeight: "100vh", backgroundColor: canvasBg, color: isDark ? "#F1F5F9" : "#0F172A" }}>
      <header style={{ position: "sticky", top: 0, zIndex: 30, backgroundColor: surfaceBg, borderBottom: `1px solid ${borderCol}` }}>
        <div style={{ maxWidth: 1024, margin: "0 auto", padding: "12px 16px", display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            {branding.logoUrl && <img src={branding.logoUrl} alt={branding.brandName} style={{ height: 26, objectFit: "contain" }} />}
            <strong style={{ fontSize: 15 }}>{branding.brandName || "Band Auth 联调靶场"}</strong>
            <nav style={{ display: "flex", gap: 6 }}>
              {([["article", "公开文章与弹窗靶场"], ["account", "C 端账户中心"], ["admin", "B 端管理微件"]] as const).map(([key, label]) => (
                <button key={key} type="button" onClick={() => setTab(key)} style={btnCss(tab === key)}>{label}</button>
              ))}
            </nav>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button type="button" onClick={onToggleBrandDemo} data-testid="toggle-brand-demo" style={btnCss()}>
              {brandDemoMode === "square-logo"
                ? "弹窗品牌：方形 SVG Logo"
                : brandDemoMode === "zero-config"
                  ? "弹窗品牌：无 Logo 零配置保底"
                  : "弹窗品牌：远端联调"}
            </button>
            <button type="button" onClick={onToggleDark} data-testid="toggle-dark-mode" style={btnCss()}>
              {isDark ? "暗黑 .dark" : "浅色 Light"}
            </button>
            <button type="button" onClick={onTogglePreset} data-testid="toggle-theme-preset" style={btnCss()}>
              {themePreset === "terminal" ? "锐利终端风 (2px 黑金)" : "默认圆角 (8px)"}
            </button>
            <AuthHeaderSlot
              loading={!loaded || !bffState.loaded}
              authenticated={isAuthenticated || bffState.authenticated}
              width={96}
              height={36}
              signedOutFallback={<button type="button" onClick={() => setModalOpen(true)} style={btnCss(true)}>登录</button>}
              signedInFallback={
                isAuthenticated ? (
                  <UserButton showEmail onProfileClick={() => setTab("account")} onSignOut={handleFullSignOut} />
                ) : (
                  <button type="button" onClick={handleFullSignOut} style={btnCss()}>
                    {bffState.email || bffState.name || "已登录 BFF"} · 退出
                  </button>
                )
              }
            />
          </div>
        </div>
      </header>

      <main style={{ maxWidth: 1024, margin: "0 auto", padding: "24px 16px 72px", display: "grid", gap: 20 }}>
        <SessionExpiredModal
          bffBasePath="/api/auth"
          retryIdempotentQuery={refreshDraftPreview}
          onRecovered={async () => {
            await refresh();
            await syncBffSession();
            appendLog("SessionExpiredModal 重验完成，幂等预览已刷新，草稿原文保留");
          }}
        />

        {tab === "article" ? (
          <>
            <article style={{ ...cardCss, display: "grid", gap: 16 }}>
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 8, fontSize: 12, color: mutedText }}>
                <span>公开站浏览器靶场 · IdP: {auth.client.baseUrl} · Client: {auth.client.clientId || IDP_CLIENT_ID}</span>
                <span>BFF 会话：{!bffState.loaded ? "检测中…" : bffState.authenticated ? `有效 (${bffState.email ?? bffState.name ?? "已认证"})` : "未登录/已过期"}</span>
              </div>
              <h1 style={{ margin: 0, fontSize: 22 }}>基于 OIDC + BFF 5 路由的零阻塞嵌入式认证实战</h1>
              {ARTICLE_SECTIONS.map((sec) => (
                <section key={sec.title} style={{ display: "grid", gap: 8 }}>
                  <h2 style={{ margin: 0, fontSize: 16 }}>{sec.title}</h2>
                  <p style={{ margin: 0, fontSize: 14, lineHeight: 1.85, color: mutedText }}>{sec.body}</p>
                </section>
              ))}
            </article>

            <section style={{ ...cardCss, display: "grid", gap: 12 }} aria-label="评论与草稿编辑区">
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <h2 style={{ margin: 0, fontSize: 16 }}>长篇评论与草稿工作区（401 无损保草稿测试）</h2>
                <span style={{ fontSize: 12, color: mutedText }}>当前用户：{user?.email || bffState.email || "游客浏览态"}</span>
              </div>
              <textarea
                aria-label="评论草稿输入框"
                value={draftComment}
                onChange={(e) => setDraftComment(e.target.value)}
                rows={6}
                style={{
                  width: "100%", boxSizing: "border-box", padding: 12, borderRadius: radiusPx,
                  border: `1px solid ${borderCol}`, backgroundColor: canvasBg,
                  color: isDark ? "#F1F5F9" : "#0F172A", fontSize: 14, lineHeight: 1.6,
                }}
              />
              {draftFeedback && (
                <div role="status" style={{ padding: "8px 12px", borderRadius: radiusPx, fontSize: 13, border: `1px solid ${draftFeedback.kind === "ok" ? "#047857" : "#BE123C"}`, color: draftFeedback.kind === "ok" ? (isDark ? "#34D399" : "#047857") : isDark ? "#FB7185" : "#BE123C" }}>
                  {draftFeedback.text}
                </div>
              )}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <button type="button" onClick={() => setModalOpen(true)} style={btnCss(true)}>打开登录弹窗</button>
                <button type="button" disabled={busyAction !== null} onClick={() => void handleSaveDraft()} style={btnCss(true)}>
                  {busyAction === "save" ? "保存中…" : "保存草稿（写操作）"}
                </button>
                <button type="button" disabled={busyAction !== null} onClick={() => void refreshDraftPreview()} style={btnCss()}>
                  刷新预览（只读幂等查询）
                </button>
                <button type="button" disabled={busyAction !== null} onClick={() => void handleExpireBffSession()} style={btnCss()}>
                  {busyAction === "expire" ? "处理中…" : "模拟 BFF 会话过期"}
                </button>
              </div>
              {serverDraft && (
                <div style={{ padding: 12, borderRadius: radiusPx, border: `1px dashed ${borderCol}`, fontSize: 13, color: mutedText }}>
                  <div>服务端草稿快照（{serverDraft.savedAt}）：</div>
                  <div style={{ marginTop: 4, color: isDark ? "#F1F5F9" : "#0F172A" }}>{serverDraft.content}</div>
                </div>
              )}
            </section>

            <section style={{ ...cardCss, display: "grid", gap: 8 }}>
              <h2 style={{ margin: 0, fontSize: 15 }}>跨标签生命周期日志（BroadcastChannel: band-auth-lifecycle）</h2>
              {lifecycleLog.length === 0 ? (
                <p style={{ margin: 0, fontSize: 13, color: mutedText }}>同源打开多个标签页或执行登录、退出、401 重验操作，此处实时显示事件流。</p>
              ) : (
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: mutedText }}>
                  {lifecycleLog.map((item, idx) => <li key={idx}>{item}</li>)}
                </ul>
              )}
            </section>
          </>
        ) : tab === "account" ? (
          <section style={{ display: "grid", gap: 16 }}>
            <div style={{ ...cardCss, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 13, color: mutedText }}>内嵌 C 端认证与账户中心（AppShellSkeleton / SignIn / SignUp / AccountView）</span>
              <button type="button" onClick={() => setPreviewSkeleton((v) => !v)} style={btnCss()}>
                {previewSkeleton ? "退出骨架屏预览" : "预览 AppShellSkeleton"}
              </button>
            </div>
            {!loaded || previewSkeleton ? (
              <AppShellSkeleton label="正在确认登录状态…" delayMs={0} />
            ) : isAuthenticated && user ? (
              <AccountView />
            ) : authView === "signUp" ? (
              <SignUp onSignInClick={() => setAuthView("signIn")} onSuccess={() => setAuthView("signIn")} />
            ) : (
              <SignIn
                oauthQuery={oauthQuery}
                onSignUpClick={() => setAuthView("signUp")}
                onSuccess={async (payload) => {
                  const safeUrl = sanitizeNavigationUrl(payload.redirectUrl, { allowExternalHttp: true });
                  if (safeUrl) { window.location.assign(safeUrl); return; }
                  broadcastAuthLifecycleEvent({ type: "AUTH_LOGIN", sub: payload.session?.user?.id });
                  await refresh();
                  await syncBffSession();
                }}
              />
            )}
          </section>
        ) : (
          <section style={{ display: "grid", gap: 12 }}>
            <div style={{ ...cardCss, fontSize: 13, color: mutedText }}>
              B 端嵌入式管理微件（<code>transport.kind = "widget"</code>），通过业务 BFF <code>{WIDGET_TOKEN_ENDPOINT}</code> 获取短期令牌。
            </div>
            <BandAuthProvider transport={widgetTransport} autoLoad={false} appearance={appearance}>
              <UsersManagement transport={widgetTransport} allowImpersonate={false} />
            </BandAuthProvider>
          </section>
        )}
      </main>

      <SignInModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        bffBasePath="/api/auth"
        oauthQuery={oauthQuery}
        onSuccess={async () => {
          setModalOpen(false);
          await refresh();
          await syncBffSession();
          appendLog("SignInModal 登录并完成 BFF 换票，scrollY 与草稿保留");
        }}
      />
    </div>
  );
}

export default function App() {
  const [isDark, setIsDark] = useState(false);
  const [themePreset, setThemePreset] = useState<ThemePreset>("default");
  const [brandDemoMode, setBrandDemoMode] = useState<BrandDemoMode>(readInitialBrandDemoMode);
  const [modalOpen, setModalOpen] = useState(false);
  useEffect(() => { document.documentElement.classList.toggle("dark", isDark); }, [isDark]);

  const sessionTransport = useMemo<BandAuthTransport>(() => ({ kind: "session", baseUrl: IDP_BASE_URL, clientId: IDP_CLIENT_ID }), []);
  const appearance = useMemo<BandAuthAppearance>(() => {
    if (brandDemoMode === "zero-config") return {};
    return {
      variables: themePreset === "terminal"
        ? { borderRadius: "2px", primaryColor: isDark ? "#E5B32A" : "#8A5A00" }
        : { borderRadius: "8px" },
    };
  }, [brandDemoMode, isDark, themePreset]);

  const initialBranding = useMemo(
    () => (brandDemoMode === "live" ? undefined : buildDemoBranding(brandDemoMode)),
    [brandDemoMode],
  );
  const initialLoginMethods = useMemo(
    () => (brandDemoMode === "live" ? undefined : DEMO_LOGIN_METHODS),
    [brandDemoMode],
  );

  const cycleBrandDemoMode = useCallback(() => {
    setBrandDemoMode((prev) => {
      if (prev === "square-logo") return "zero-config";
      if (prev === "zero-config") return HAS_LIVE_IDP ? "live" : "square-logo";
      return "square-logo";
    });
  }, []);

  return (
    <BandAuthProvider
      key={brandDemoMode}
      transport={sessionTransport}
      locale="zh-CN"
      appearance={appearance}
      autoLoad={brandDemoMode === "live"}
      initialBranding={initialBranding}
      initialLoginMethods={initialLoginMethods}
      initialSession={brandDemoMode === "live" ? undefined : null}
    >
      <EmbeddedDemoPortal
        isDark={isDark}
        onToggleDark={() => setIsDark((v) => !v)}
        themePreset={themePreset}
        onTogglePreset={() => setThemePreset((v) => (v === "default" ? "terminal" : "default"))}
        brandDemoMode={brandDemoMode}
        onToggleBrandDemo={cycleBrandDemoMode}
        modalOpen={modalOpen}
        setModalOpen={setModalOpen}
        appearance={appearance}
      />
    </BandAuthProvider>
  );
}
