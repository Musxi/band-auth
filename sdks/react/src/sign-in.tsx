import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { AuthSessionResult, LoginMethod } from "@idp/js";
import { useBranding, useIdpAuth } from "./auth-context.js";
import {
  alertErrorStyle,
  alertInfoStyle,
  cardStyle,
  inputStyle,
  outlineButtonStyle,
  primaryButtonStyle,
} from "./styles.js";
import type { SignInProps } from "./types.js";

type PrimaryTab = "email_password" | "username_password" | "email_otp" | "phone_otp" | "magic_link";

const TAB_LABELS: Record<PrimaryTab, string> = {
  email_password: "邮箱密码",
  username_password: "用户名",
  email_otp: "邮箱验证码",
  phone_otp: "手机验证码",
  magic_link: "免密链接",
};

const ALL_TABS: PrimaryTab[] = [
  "email_password",
  "username_password",
  "email_otp",
  "phone_otp",
  "magic_link",
];

function resolveCallbackUrl(explicit?: string): string {
  if (explicit) return explicit;
  if (typeof window !== "undefined") return window.location.href;
  return "/";
}

/**
 * 嵌入式登录组件：支持邮箱/用户名密码、邮箱/手机 OTP、免密链接、Passkey、社交登录、2FA 二次验证与 OAuth continue。
 */
export function SignIn({
  onSuccess,
  onError,
  oauthQuery,
  callbackURL,
  forgotPasswordUrl,
  onForgotPasswordClick,
  signUpUrl,
  onSignUpClick,
  className,
}: SignInProps) {
  const { client, loginMethods, refreshSession } = useIdpAuth();
  const branding = useBranding();

  const effectiveMethods: readonly LoginMethod[] =
    loginMethods?.effectiveMethods?.length ? loginMethods.effectiveMethods : ["email_password"];

  const visibleTabs = useMemo(
    () => ALL_TABS.filter((tab) => effectiveMethods.includes(tab)),
    [effectiveMethods],
  );

  const [activeTab, setActiveTab] = useState<PrimaryTab>(() => visibleTabs[0] ?? "email_password");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);

  const [twoFactorStep, setTwoFactorStep] = useState(false);
  const [twoFactorMode, setTwoFactorMode] = useState<"totp" | "backup">("totp");
  const [twoFactorCode, setTwoFactorCode] = useState("");

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (visibleTabs.length > 0 && !visibleTabs.includes(activeTab)) {
      setActiveTab(visibleTabs[0]!);
    }
  }, [visibleTabs, activeTab]);

  const socialButtons = useMemo(
    () => (loginMethods?.socialProviders ?? []).filter((item) => item.enabled),
    [loginMethods],
  );
  const passkeyEnabled = effectiveMethods.includes("passkey");

  async function finalizeLogin(result: AuthSessionResult) {
    if (result.twoFactorRedirect) {
      setTwoFactorStep(true);
      setTwoFactorMode("totp");
      setTwoFactorCode("");
      setBusy(false);
      return;
    }

    let redirectUrl: string | undefined;
    if (oauthQuery) {
      const continued = await client.continueOAuthAuthorization(oauthQuery);
      redirectUrl = continued.url ?? continued.uri;
    }

    const session = await refreshSession();
    setBusy(false);
    if (onSuccess) {
      await onSuccess({ result, session, redirectUrl });
      return;
    }
    if (redirectUrl && typeof window !== "undefined") {
      window.location.assign(redirectUrl);
    }
  }

  function handleFailure(err: unknown) {
    const errorObj = err instanceof Error ? err : new Error(String(err));
    setError(errorObj.message || "登录失败，请稍后重试");
    setBusy(false);
    onError?.(errorObj);
  }

  async function handlePrimarySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setNotice("");
    setBusy(true);

    try {
      if (activeTab === "email_password") {
        const res = await client.signInWithEmail({ email, password });
        await finalizeLogin(res);
        return;
      }
      if (activeTab === "username_password") {
        const res = await client.signInWithUsername({ username, password });
        await finalizeLogin(res);
        return;
      }
      if (activeTab === "email_otp") {
        if (!otpSent) {
          await client.sendEmailOtp({ email, type: "sign-in" });
          setOtpSent(true);
          setNotice("已发送一次性邮箱验证码，请查收邮箱。");
          setBusy(false);
          return;
        }
        const res = await client.verifyEmailOtp({ email, otp: otpCode, type: "sign-in" });
        await finalizeLogin(res);
        return;
      }
      if (activeTab === "phone_otp") {
        if (!otpSent) {
          await client.sendPhoneOtp({ phoneNumber });
          setOtpSent(true);
          setNotice("已发送短信验证码，请注意查收。");
          setBusy(false);
          return;
        }
        const res = await client.verifyPhoneOtp({ phoneNumber, code: otpCode });
        await finalizeLogin(res);
        return;
      }
      if (activeTab === "magic_link") {
        await client.sendMagicLink({
          email,
          callbackURL: resolveCallbackUrl(callbackURL),
        });
        setNotice("已发送免密登录链接到您的邮箱，请点击链接完成登录。");
        setBusy(false);
      }
    } catch (err) {
      handleFailure(err);
    }
  }

  async function handleTwoFactorSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const res =
        twoFactorMode === "totp"
          ? await client.verifyTotp({ code: twoFactorCode })
          : await client.verifyBackupCode({ code: twoFactorCode });
      await finalizeLogin(res);
    } catch (err) {
      handleFailure(err);
    }
  }

  async function handlePasskeyClick() {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const res = await client.signInWithPasskey();
      await finalizeLogin(res);
    } catch (err) {
      handleFailure(err);
    }
  }

  async function handleSocialClick(provider: string) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const url = await client.getSocialSignInUrl({
        provider,
        callbackURL: resolveCallbackUrl(callbackURL),
      });
      if (typeof window !== "undefined") {
        window.location.assign(url);
      }
    } catch (err) {
      handleFailure(err);
    }
  }

  const title = branding.data?.branding?.copy?.loginTitle?.trim() || `登录 ${branding.brandName}`;
  const subtitle =
    branding.data?.branding?.copy?.loginSubtitle?.trim() || "请验证身份以继续访问应用";

  if (twoFactorStep) {
    return (
      <section data-idp-signin="" data-step="two-factor" className={className} style={cardStyle}>
        <h2 style={{ margin: "0 0 0.25rem", fontSize: "1.125rem", fontWeight: 600 }}>
          双因素身份验证（2FA）
        </h2>
        <p style={{ margin: "0 0 1rem", fontSize: "0.8125rem", color: "var(--idp-muted)" }}>
          {twoFactorMode === "totp"
            ? "请输入验证器中的 6 位 TOTP 动态码"
            : "请输入未使用的恢复备份码"}
        </p>
        <form onSubmit={handleTwoFactorSubmit} style={{ display: "grid", gap: "0.75rem" }}>
          <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
            <span>{twoFactorMode === "totp" ? "6 位动态验证码" : "恢复备份码"}</span>
            <input
              type="text"
              required
              autoComplete="one-time-code"
              inputMode={twoFactorMode === "totp" ? "numeric" : "text"}
              placeholder={twoFactorMode === "totp" ? "000000" : "XXXXX-XXXXX"}
              value={twoFactorCode}
              disabled={busy}
              onChange={(e) => setTwoFactorCode(e.target.value)}
              style={inputStyle}
            />
          </label>
          {error && (
            <div role="alert" style={alertErrorStyle}>
              {error}
            </div>
          )}
          <button type="submit" disabled={busy} style={primaryButtonStyle}>
            {busy ? "正在验证…" : "验证并继续"}
          </button>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontSize: "0.75rem",
              color: "var(--idp-muted)",
            }}
          >
            <button
              type="button"
              onClick={() => {
                setTwoFactorMode((prev) => (prev === "totp" ? "backup" : "totp"));
                setTwoFactorCode("");
                setError("");
              }}
              style={{ border: "none", background: "none", cursor: "pointer", color: "inherit" }}
            >
              {twoFactorMode === "totp" ? "改用备份码" : "改用 TOTP 验证码"}
            </button>
            <button
              type="button"
              onClick={() => {
                setTwoFactorStep(false);
                setError("");
              }}
              style={{ border: "none", background: "none", cursor: "pointer", color: "inherit" }}
            >
              返回登录
            </button>
          </div>
        </form>
      </section>
    );
  }

  return (
    <section data-idp-signin="" className={className} style={cardStyle}>
      <div style={{ marginBottom: "1rem" }}>
        {branding.logoUrl && (
          <img
            src={branding.logoUrl}
            alt={branding.brandName}
            style={{ height: "2rem", marginBottom: "0.5rem", objectFit: "contain" }}
          />
        )}
        <h2 style={{ margin: 0, fontSize: "1.125rem", fontWeight: 600 }}>{title}</h2>
        <p style={{ margin: "0.25rem 0 0", fontSize: "0.8125rem", color: "var(--idp-muted)" }}>
          {subtitle}
        </p>
      </div>

      {visibleTabs.length > 1 && (
        <div
          role="tablist"
          aria-label="登录方式"
          style={{ display: "flex", flexWrap: "wrap", gap: "0.375rem", marginBottom: "1rem" }}
        >
          {visibleTabs.map((tab) => {
            const active = tab === activeTab;
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setActiveTab(tab);
                  setOtpSent(false);
                  setOtpCode("");
                  setError("");
                  setNotice("");
                }}
                style={{
                  padding: "0.375rem 0.625rem",
                  fontSize: "0.75rem",
                  borderRadius: "var(--idp-radius, 0.5rem)",
                  border: "1px solid var(--idp-border, #e2e8f0)",
                  backgroundColor: active ? "var(--idp-primary, #18181b)" : "transparent",
                  color: active ? "var(--idp-primary-foreground, #fafafa)" : "var(--idp-fg)",
                  cursor: "pointer",
                }}
              >
                {TAB_LABELS[tab]}
              </button>
            );
          })}
        </div>
      )}

      <form onSubmit={handlePrimarySubmit} style={{ display: "grid", gap: "0.75rem" }}>
        {(activeTab === "email_password" || activeTab === "email_otp" || activeTab === "magic_link") && (
          <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
            <span>邮箱</span>
            <input
              type="email"
              required
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              disabled={busy}
              onChange={(e) => setEmail(e.target.value)}
              style={inputStyle}
            />
          </label>
        )}

        {activeTab === "username_password" && (
          <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
            <span>用户名</span>
            <input
              type="text"
              required
              autoComplete="username"
              placeholder="请输入用户名"
              value={username}
              disabled={busy}
              onChange={(e) => setUsername(e.target.value)}
              style={inputStyle}
            />
          </label>
        )}

        {activeTab === "phone_otp" && (
          <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
            <span>手机号</span>
            <input
              type="tel"
              required
              autoComplete="tel"
              placeholder="+8613800138000"
              value={phoneNumber}
              disabled={busy}
              onChange={(e) => setPhoneNumber(e.target.value)}
              style={inputStyle}
            />
          </label>
        )}

        {(activeTab === "email_password" || activeTab === "username_password") && (
          <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>密码</span>
              {activeTab === "email_password" && (forgotPasswordUrl || onForgotPasswordClick) && (
                <a
                  href={forgotPasswordUrl || "#forgot-password"}
                  onClick={
                    onForgotPasswordClick
                      ? (e) => {
                          e.preventDefault();
                          onForgotPasswordClick();
                        }
                      : undefined
                  }
                  style={{ fontSize: "0.75rem", color: "var(--idp-muted)" }}
                >
                  忘记密码？
                </a>
              )}
            </div>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              disabled={busy}
              onChange={(e) => setPassword(e.target.value)}
              style={inputStyle}
            />
          </label>
        )}

        {(activeTab === "email_otp" || activeTab === "phone_otp") && otpSent && (
          <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
            <span>6 位验证码</span>
            <input
              type="text"
              required
              inputMode="numeric"
              maxLength={6}
              placeholder="000000"
              value={otpCode}
              disabled={busy}
              onChange={(e) => setOtpCode(e.target.value)}
              style={inputStyle}
            />
          </label>
        )}

        {error && (
          <div role="alert" style={alertErrorStyle}>
            {error}
          </div>
        )}
        {notice && (
          <div role="status" style={alertInfoStyle}>
            {notice}
          </div>
        )}

        <button type="submit" disabled={busy} style={primaryButtonStyle}>
          {busy
            ? "处理中…"
            : activeTab === "magic_link"
              ? "发送免密登录链接"
              : (activeTab === "email_otp" || activeTab === "phone_otp") && !otpSent
                ? "发送验证码"
                : "登录"}
        </button>
      </form>

      {(passkeyEnabled || socialButtons.length > 0) && (
        <div
          style={{
            display: "grid",
            gap: "0.5rem",
            marginTop: "1rem",
            paddingTop: "1rem",
            borderTop: "1px solid var(--idp-border, #e2e8f0)",
          }}
        >
          {passkeyEnabled && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handlePasskeyClick()}
              style={outlineButtonStyle}
            >
              使用 Passkey 通行密钥登录
            </button>
          )}
          {socialButtons.map((btn) => (
            <button
              key={btn.id}
              type="button"
              disabled={busy}
              onClick={() => void handleSocialClick(btn.id)}
              style={outlineButtonStyle}
            >
              使用 {btn.label} 登录
            </button>
          ))}
        </div>
      )}

      {(signUpUrl || onSignUpClick) && branding.signupEnabled && (
        <p
          style={{
            margin: "1rem 0 0",
            fontSize: "0.75rem",
            textAlign: "center",
            color: "var(--idp-muted)",
          }}
        >
          还没有账号？{" "}
          <a
            href={signUpUrl || "#sign-up"}
            onClick={
              onSignUpClick
                ? (e) => {
                    e.preventDefault();
                    onSignUpClick();
                  }
                : undefined
            }
            style={{ color: "var(--idp-primary)" }}
          >
            立即注册
          </a>
        </p>
      )}
    </section>
  );
}
