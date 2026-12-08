/**
 * 形态 D（完全自建 Headless UI）参考页面：
 * 1. 使用 @band-auth/js 的 createIdpClient 读取用户池品牌与生效登录方式；
 * 2. 处理邮箱密码登录与 2FA TOTP 二次验证；
 * 3. 当 URL 携带 IdP 重定向下发的**已签名** `oauth_query`（含 `sig=`）时，登录完成后调用
 *    `client.continueOAuthAuthorization(oauthQuery)` 完成授权码签发与回调跳转。
 *
 * ⚠️ 区分「已签名 oauth_query」与「BFF JSON 换票桥（/start?format=json）」：
 * - 已签名 `oauth_query`：由 IdP `/oauth2/authorize` 302 重定向到本自建登录页时附带，含服务端 HMAC `sig=` 签名，
 *   可安全传给 `client.continueOAuthAuthorization(oauthQuery)`（POST `/oauth2/continue`）；
 * - BFF JSON 换票桥：若走站内弹窗/不跳页模式调用 BFF `/api/auth/start?format=json`，切勿把其返回的未签名 `oauthQuery`
 *   直接发往 `/oauth2/continue`（会报 `invalid_signature`），而应由浏览器带 `credentials: "include"` 与
 *   `Accept: application/json` 请求 `GET authorizeUrl` 直接取回带 `code` 的回调地址，再交由 BFF `/api/auth/callback?format=json` 换票。
 */
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  IdpError,
  createIdpClient,
  type BrandingResponse,
  type PublicLoginMethodsResponse,
} from "@band-auth/js";

// 若通过 src/auth-proxy.ts 同域反代，可设为 `${window.location.origin}/api/auth`
const IDP_BASE_URL =
  import.meta.env.VITE_IDP_BASE_URL || "https://auth.example.com";
const IDP_CLIENT_ID = import.meta.env.VITE_IDP_CLIENT_ID || "cs_live_app_demo";

export default function CustomLoginPage() {
  const client = useMemo(
    () => createIdpClient({ baseUrl: IDP_BASE_URL, clientId: IDP_CLIENT_ID }),
    [],
  );
  const oauthQuery = useMemo(
    () =>
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("oauth_query") ?? ""
        : "",
    [],
  );

  const [branding, setBranding] = useState<BrandingResponse | null>(null);
  const [policy, setPolicy] = useState<PublicLoginMethodsResponse | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [needsTwoFactor, setNeedsTwoFactor] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void Promise.all([
      client.getBranding().catch(() => null),
      client.getLoginMethods().catch(() => null),
    ]).then(([b, p]) => {
      if (b) setBranding(b);
      if (p) setPolicy(p);
    });
  }, [client]);

  function isSafeHttpUrl(raw: string): boolean {
    try {
      const parsed = new URL(raw, window.location.origin);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  }

  async function finishLoginAndContinueOAuth() {
    if (oauthQuery) {
      // 仅对 IdP 重定向携带的已签名 oauth_query 调用 /oauth2/continue；
      // 若需 BFF JSON 换票桥（/start?format=json），请改为请求 GET authorizeUrl 再回调 /api/auth/callback?format=json。
      const next = await client.continueOAuthAuthorization(oauthQuery);
      const targetUrl = next.url ?? next.uri;
      if (targetUrl && isSafeHttpUrl(targetUrl)) {
        window.location.assign(targetUrl);
        return;
      }
    }
    window.location.assign("/");
  }

  async function handlePasswordLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const result = await client.signInWithEmail({
        email: email.trim(),
        password,
      });
      if (result.twoFactorRedirect) {
        setNeedsTwoFactor(true);
        return;
      }
      await finishLoginAndContinueOAuth();
    } catch (err) {
      setError(err instanceof IdpError ? err.message : "登录失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }

  async function handleTwoFactorSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await client.verifyTotp({ code: totpCode.trim() });
      await finishLoginAndContinueOAuth();
    } catch (err) {
      setError(err instanceof IdpError ? err.message : "验证码校验失败");
    } finally {
      setBusy(false);
    }
  }

  const displayName =
    branding?.branding.brandName || policy?.siteName || "应用登录";

  return (
    <main style={{ maxWidth: 380, margin: "64px auto", padding: 24 }}>
      <h1 style={{ fontSize: 20, marginBottom: 8 }}>{displayName}</h1>
      {branding?.branding.copy?.loginSubtitle && (
        <p style={{ fontSize: 13, opacity: 0.75, marginBottom: 16 }}>
          {branding.branding.copy.loginSubtitle}
        </p>
      )}

      {needsTwoFactor ? (
        <form onSubmit={handleTwoFactorSubmit} style={{ display: "grid", gap: 12 }}>
          <label htmlFor="totp-code">请输入 6 位双因素动态码</label>
          <input
            id="totp-code"
            inputMode="numeric"
            maxLength={6}
            required
            value={totpCode}
            onChange={(e) => setTotpCode(e.target.value)}
          />
          {error && <p role="alert">{error}</p>}
          <button type="submit" disabled={busy}>
            {busy ? "验证中…" : "验证并继续"}
          </button>
        </form>
      ) : (
        <form onSubmit={handlePasswordLogin} style={{ display: "grid", gap: 12 }}>
          <label htmlFor="login-email">邮箱</label>
          <input
            id="login-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />

          <label htmlFor="login-password">密码</label>
          <input
            id="login-password"
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />

          {error && <p role="alert">{error}</p>}
          <button type="submit" disabled={busy}>
            {busy ? "登录中…" : "登录"}
          </button>
        </form>
      )}
    </main>
  );
}
