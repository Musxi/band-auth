import { useState, type FormEvent } from "react";
import { useBranding, useIdpAuth } from "./auth-context.js";
import {
  alertErrorStyle,
  alertInfoStyle,
  cardStyle,
  inputStyle,
  outlineButtonStyle,
  primaryButtonStyle,
} from "./styles.js";
import type { SignUpProps } from "./types.js";

/**
 * 嵌入式注册组件：自动依据 `branding.signupEnabled` 展示注册表单或开放状态提示。
 */
export function SignUp({
  onSuccess,
  onError,
  allowSignup,
  callbackURL,
  signInUrl,
  onSignInClick,
  className,
}: SignUpProps) {
  const { client, clientId } = useIdpAuth();
  const branding = useBranding();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [registeredEmail, setRegisteredEmail] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const isSignupOpen =
    allowSignup !== undefined
      ? allowSignup
      : !branding.loaded || branding.signupEnabled;

  const title =
    branding.data?.branding?.copy?.signUpTitle?.trim() || `注册 ${branding.brandName} 账号`;
  const subtitle =
    branding.data?.branding?.copy?.signUpSubtitle?.trim() ||
    `创建账号以安全访问 ${branding.brandName}`;

  if (!isSignupOpen) {
    return (
      <section data-idp-signup="" data-signup-enabled="false" className={className} style={cardStyle}>
        <h2 style={{ margin: "0 0 0.375rem", fontSize: "1.125rem", fontWeight: 600 }}>
          暂未开放自主注册
        </h2>
        <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--idp-muted)" }}>
          当前用户池未开启公开注册，请联系管理员邀请或使用已有账号登录。
        </p>
        {(signInUrl || onSignInClick) && (
          <div style={{ marginTop: "1rem" }}>
            <a
              href={signInUrl || "#sign-in"}
              onClick={
                onSignInClick
                  ? (e) => {
                      e.preventDefault();
                      onSignInClick();
                    }
                  : undefined
              }
              style={{
                display: "inline-block",
                fontSize: "0.8125rem",
                color: "var(--idp-primary)",
              }}
            >
              返回登录
            </a>
          </div>
        )}
      </section>
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setNotice("");

    const cleanName = name.trim();
    const cleanEmail = email.trim();
    if (!cleanName) {
      setError("请输入显示名称");
      return;
    }
    if (password.length < 12 || password.length > 128) {
      setError("密码长度必须为 12–128 位");
      return;
    }
    if (password !== confirmPassword) {
      setError("两次输入的密码不一致");
      return;
    }

    setBusy(true);
    try {
      const result = await client.signUpWithEmail({
        name: cleanName,
        email: cleanEmail,
        password,
        ...(clientId ? { clientId } : {}),
        ...(callbackURL ? { callbackURL } : {}),
      });
      setRegisteredEmail(cleanEmail);
      setBusy(false);
      await onSuccess?.({ result, email: cleanEmail });
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setError(errObj.message || "注册失败，请检查输入信息");
      setBusy(false);
      onError?.(errObj);
    }
  }

  async function handleResend() {
    if (busy || !registeredEmail) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await client.resendVerificationEmail({
        email: registeredEmail,
        ...(callbackURL ? { callbackURL } : {}),
      });
      setNotice("验证邮件已重新发送，请查收邮箱。");
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setError(errObj.message || "发送验证邮件失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section data-idp-signup="" data-signup-enabled="true" className={className} style={cardStyle}>
      <div style={{ marginBottom: "1rem" }}>
        <h2 style={{ margin: 0, fontSize: "1.125rem", fontWeight: 600 }}>{title}</h2>
        <p style={{ margin: "0.25rem 0 0", fontSize: "0.8125rem", color: "var(--idp-muted)" }}>
          {subtitle}
        </p>
      </div>

      {registeredEmail ? (
        <div style={{ display: "grid", gap: "0.75rem" }}>
          <div role="status" style={alertInfoStyle}>
            已向 <strong>{registeredEmail}</strong> 发送邮箱验证链接，请前往邮箱激活账号。
          </div>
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
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleResend()}
            style={outlineButtonStyle}
          >
            {busy ? "发送中…" : "重新发送验证邮件"}
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} style={{ display: "grid", gap: "0.75rem" }}>
          <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
            <span>显示名称</span>
            <input
              type="text"
              required
              autoComplete="name"
              placeholder="Alice"
              value={name}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
              style={inputStyle}
            />
          </label>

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

          <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
            <span>密码（12–128 位）</span>
            <input
              type="password"
              required
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
              value={password}
              disabled={busy}
              onChange={(e) => setPassword(e.target.value)}
              style={inputStyle}
            />
          </label>

          <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
            <span>确认密码</span>
            <input
              type="password"
              required
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
              value={confirmPassword}
              disabled={busy}
              onChange={(e) => setConfirmPassword(e.target.value)}
              style={inputStyle}
            />
          </label>

          {error && (
            <div role="alert" style={alertErrorStyle}>
              {error}
            </div>
          )}

          <button type="submit" disabled={busy} style={primaryButtonStyle}>
            {busy ? "正在注册…" : "创建账号"}
          </button>
        </form>
      )}

      {(signInUrl || onSignInClick) && (
        <p
          style={{
            margin: "1rem 0 0",
            fontSize: "0.75rem",
            textAlign: "center",
            color: "var(--idp-muted)",
          }}
        >
          已有账号？{" "}
          <a
            href={signInUrl || "#sign-in"}
            onClick={
              onSignInClick
                ? (e) => {
                    e.preventDefault();
                    onSignInClick();
                  }
                : undefined
            }
            style={{ color: "var(--idp-primary)" }}
          >
            立即登录
          </a>
        </p>
      )}
    </section>
  );
}
