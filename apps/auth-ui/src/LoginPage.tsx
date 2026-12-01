import { useEffect, useMemo, useState, type FormEvent } from "react";
import { AuthShell } from "@/components/AuthShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Eye, EyeOff, Fingerprint, Mail, ShieldCheck, Smartphone, UserRound } from "lucide-react";
import {
  fetchPublicLoginMethods,
  getStoredLastLoginMethod,
  resendVerificationEmail,
  resolvePostLoginUrl,
  sendEmailOtp,
  sendMagicLink,
  sendPhoneOtp,
  setStoredLastLoginMethod,
  signInWithAnonymous,
  signInWithEmail,
  signInWithEmailOtp,
  signInWithPasskeyCredential,
  signInWithSocialProvider,
  signInWithUsername,
  verifyPhoneOtp,
  verifyTwoFactorBackupCode,
  verifyTwoFactorTotp,
  type ApiResult,
  type PublicLoginMethodsConfig,
} from "@/lib/auth-api";
import { APP_NAME } from "@/lib/app-config";
import { safeNavigate } from "@/lib/safe-navigate";

type ActiveTab = "email_password" | "username_password" | "phone_otp" | "email_otp" | "magic_link";

const TAB_LABELS: Record<ActiveTab, string> = {
  email_password: "邮箱登录",
  username_password: "用户名",
  phone_otp: "手机验证码",
  email_otp: "邮箱验证码",
  magic_link: "免密链接",
};

/**
 * 平台统一登录页（P4 动态渲染三层策略生效方式）。
 * 页面归属平台；租户只跳转与回调，不承载登录 UI。
 */
export default function LoginPage() {
  const [config, setConfig] = useState<PublicLoginMethodsConfig | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>("email_password");
  const [lastMethod, setLastMethod] = useState<string | null>(() => getStoredLastLoginMethod());

  // 邮箱 / 用户名 + 密码
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  // OTP / Magic Link
  const [phoneNumber, setPhoneNumber] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");

  // 状态提示
  const [showTerms, setShowTerms] = useState(false);
  const [error, setError] = useState(() => {
    if (typeof window === "undefined") return "";
    const errParam = new URLSearchParams(window.location.search).get("error");
    if (errParam === "account_not_linked") {
      return "检测到该邮箱已注册账号，为保护账号安全平台已拒绝自动合并。请先使用原登录方式登录后，再前往账号中心关联绑定。";
    }
    return "";
  });
  const [errorCode, setErrorCode] = useState("");
  const [resendNote, setResendNote] = useState("");
  const [resending, setResending] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // 2FA 二次挑战状态
  const [twoFactorStep, setTwoFactorStep] = useState(false);
  const [twoFactorMode, setTwoFactorMode] = useState<"totp" | "backup">("totp");
  const [twoFactorCode, setTwoFactorCode] = useState("");

  const queryParams = useMemo(
    () => (typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams()),
    [],
  );
  const clientId = queryParams.get("client_id");

  useEffect(() => {
    let active = true;
    void fetchPublicLoginMethods(clientId).then((res) => {
      if (!active || !res) return;
      setConfig(res);
      const primaryTabs: ActiveTab[] = [
        "email_password",
        "username_password",
        "phone_otp",
        "email_otp",
        "magic_link",
      ];
      const availableTabs = primaryTabs.filter((t) => res.effectiveMethods.includes(t));
      if (availableTabs.length > 0 && !availableTabs.includes(activeTab)) {
        setActiveTab(availableTabs[0]!);
      }
    });
    return () => {
      active = false;
    };
  }, [clientId]);

  const effectiveMethods = config?.effectiveMethods ?? ["email_password"];
  const visiblePrimaryTabs = (
    ["email_password", "username_password", "phone_otp", "email_otp", "magic_link"] as ActiveTab[]
  ).filter((tab) => effectiveMethods.includes(tab));

  const enabledSocialButtons = useMemo(() => {
    if (!config) return [];
    const list: Array<{ id: string; label: string; methodKey: string }> = [];
    for (const s of config.socialProviders) {
      if (s.enabled) list.push({ id: s.id, label: s.label, methodKey: s.methodKey });
    }
    if (config.wechat.enabled) {
      list.push({ id: "wechat", label: "微信扫码登录", methodKey: "wechat_qr" });
    }
    return list;
  }, [config]);

  const passkeyEnabled = effectiveMethods.includes("passkey");
  const anonymousEnabled = Boolean(config?.anonymousEnabled);
  const lastHintEnabled = Boolean(config?.lastLoginMethodEnabled && lastMethod);

  function completeLogin(result: ApiResult, methodTag: string) {
    if (!result.ok) {
      setError(result.message);
      setErrorCode(result.code ?? "");
      setSubmitting(false);
      return;
    }
    setStoredLastLoginMethod(methodTag);
    setLastMethod(methodTag);
    if (result.twoFactorRedirect) {
      setTwoFactorStep(true);
      setTwoFactorMode("totp");
      setTwoFactorCode("");
      setSubmitting(false);
      return;
    }
    if (!safeNavigate(resolvePostLoginUrl())) {
      setError("跳转地址无效，请返回重试");
      setSubmitting(false);
    }
  }

  async function handlePrimarySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError("");
    setErrorCode("");
    setResendNote("");
    setSubmitting(true);

    if (activeTab === "email_password") {
      const res = await signInWithEmail(
        email.trim(),
        password,
        config?.turnstile.enabled ? captchaToken.trim() || undefined : undefined,
      );
      completeLogin(res, "email_password");
      return;
    }
    if (activeTab === "username_password") {
      const res = await signInWithUsername(username.trim(), password);
      completeLogin(res, "username_password");
      return;
    }
    if (activeTab === "phone_otp") {
      if (!otpSent) {
        const sendRes = await sendPhoneOtp(phoneNumber);
        setSubmitting(false);
        if (!sendRes.ok) {
          setError(sendRes.message);
          return;
        }
        setOtpSent(true);
        setResendNote("已发送短信验证码，请注意查收（60 秒冷却）。");
        return;
      }
      const verifyRes = await verifyPhoneOtp(phoneNumber, otpCode);
      completeLogin(verifyRes, "phone_otp");
      return;
    }
    if (activeTab === "email_otp") {
      if (!otpSent) {
        const sendRes = await sendEmailOtp(email);
        setSubmitting(false);
        if (!sendRes.ok) {
          setError(sendRes.message);
          return;
        }
        setOtpSent(true);
        setResendNote("已发送一次性邮箱验证码，请查收邮箱。");
        return;
      }
      const loginRes = await signInWithEmailOtp(email, otpCode);
      completeLogin(loginRes, "email_otp");
      return;
    }
    if (activeTab === "magic_link") {
      const callbackURL = resolvePostLoginUrl();
      const sendRes = await sendMagicLink(email, callbackURL);
      setSubmitting(false);
      if (!sendRes.ok) {
        setError(sendRes.message);
        return;
      }
      setStoredLastLoginMethod("magic_link");
      setResendNote("已发送免密登录链接到您的邮箱，请在 5 分钟内点击链接完成登录。");
    }
  }

  async function handleTwoFactorSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const trimmed = twoFactorCode.trim();
    if (twoFactorMode === "totp" && !/^\d{6}$/.test(trimmed)) {
      setError("请输入 6 位数字 TOTP 动态码");
      return;
    }
    if (twoFactorMode === "backup" && trimmed.length < 6) {
      setError("请输入有效的一次性备份码");
      return;
    }

    setError("");
    setSubmitting(true);
    const result =
      twoFactorMode === "totp"
        ? await verifyTwoFactorTotp(trimmed)
        : await verifyTwoFactorBackupCode(trimmed);

    if (!result.ok) {
      setError(result.message);
      setSubmitting(false);
      return;
    }

    if (!safeNavigate(resolvePostLoginUrl())) {
      setError("跳转地址无效，请返回重试");
      setSubmitting(false);
    }
  }

  async function handleSocialClick(providerId: string, methodKey: string) {
    setError("");
    setSubmitting(true);
    setStoredLastLoginMethod(methodKey);
    const res = await signInWithSocialProvider(providerId, resolvePostLoginUrl());
    if (!res.ok) {
      setError(res.message);
      setSubmitting(false);
      return;
    }
    if (res.url) {
      window.location.href = res.url;
      return;
    }
    setSubmitting(false);
  }

  async function handlePasskeySignIn() {
    setError("");
    setSubmitting(true);
    const res = await signInWithPasskeyCredential();
    completeLogin(res, "passkey");
  }

  async function handleAnonymousSignIn() {
    setError("");
    setSubmitting(true);
    const res = await signInWithAnonymous();
    completeLogin(res, "anonymous");
  }

  const brandName = config?.appName || APP_NAME;

  return (
    <AuthShell
      title={`登录 ${brandName}`}
      pageTitle="登录"
      subtitle={config?.siteName ? `正在前往：${config.siteName}` : undefined}
      footer={
        <div className="space-y-2">
          <p>
            继续登录即代表你知晓并同意{" "}
            <button
              type="button"
              aria-expanded={showTerms}
              onClick={() => setShowTerms((v) => !v)}
              className="underline underline-offset-4 hover:text-foreground"
            >
              服务说明与隐私原则
            </button>
          </p>
          {showTerms && (
            <div className="rounded-md border border-border bg-background p-3 text-left text-[11px] leading-relaxed text-muted-foreground">
              {brandName} 仅作为统一身份认证平台，向已授权站点提供最小身份标识与必要用户信息，不存储或共享第三方站点业务数据。
            </div>
          )}
        </div>
      }
    >
      <Card>
        {twoFactorStep ? (
          <>
            <CardHeader className="pb-2">
              <div className="flex items-center gap-1.5 text-sm font-medium">
                <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
                双因素身份验证（2FA）
              </div>
              <p className="text-xs text-muted-foreground">
                {twoFactorMode === "totp"
                  ? "请输入身份验证器中的 6 位动态验证码以完成登录"
                  : "请输入任一未使用的 10 位一次性恢复备份码"}
              </p>
            </CardHeader>
            <CardContent>
              <form className="space-y-4" onSubmit={handleTwoFactorSubmit}>
                <div className="space-y-1.5">
                  <Label htmlFor="two-factor-code">
                    {twoFactorMode === "totp" ? "6 位 TOTP 验证码" : "一次性备份码"}
                  </Label>
                  <Input
                    id="two-factor-code"
                    inputMode={twoFactorMode === "totp" ? "numeric" : "text"}
                    autoComplete="one-time-code"
                    autoFocus
                    placeholder={twoFactorMode === "totp" ? "000000" : "XXXXX-XXXXX"}
                    maxLength={twoFactorMode === "totp" ? 6 : 32}
                    required
                    value={twoFactorCode}
                    disabled={submitting}
                    onChange={(e) =>
                      setTwoFactorCode(
                        twoFactorMode === "totp"
                          ? e.target.value.replace(/[^\d]/g, "").slice(0, 6)
                          : e.target.value,
                      )
                    }
                  />
                </div>

                {error && (
                  <div
                    role="alert"
                    aria-live="polite"
                    className="rounded-sm border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                  >
                    {error}
                  </div>
                )}

                <Button type="submit" className="w-full" disabled={submitting}>
                  {submitting ? "正在验证…" : "验证并继续登录"}
                </Button>

                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <button
                    type="button"
                    className="underline-offset-4 hover:text-foreground hover:underline"
                    onClick={() => {
                      setTwoFactorMode((m) => (m === "totp" ? "backup" : "totp"));
                      setTwoFactorCode("");
                      setError("");
                    }}
                  >
                    {twoFactorMode === "totp" ? "改用一次性备份码" : "改用 TOTP 动态码"}
                  </button>
                  <button
                    type="button"
                    className="underline-offset-4 hover:text-foreground hover:underline"
                    onClick={() => {
                      setTwoFactorStep(false);
                      setTwoFactorCode("");
                      setError("");
                    }}
                  >
                    返回账号密码登录
                  </button>
                </div>
              </form>
            </CardContent>
          </>
        ) : (
          <>
            <CardHeader className="space-y-2 pb-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-medium">{TAB_LABELS[activeTab]}</div>
                {lastHintEnabled && (
                  <Badge data-testid="last-login-method-badge" variant="secondary" className="text-[11px]">
                    上次使用：{TAB_LABELS[lastMethod as ActiveTab] ?? lastMethod}
                  </Badge>
                )}
              </div>
              {visiblePrimaryTabs.length > 1 && (
                <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="切换登录方式">
                  {visiblePrimaryTabs.map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      role="tab"
                      aria-selected={activeTab === tab}
                      onClick={() => {
                        setActiveTab(tab);
                        setOtpSent(false);
                        setOtpCode("");
                        setError("");
                        setResendNote("");
                      }}
                      className={`rounded-md border px-2.5 py-1 text-xs transition-colors ${
                        activeTab === tab
                          ? "border-primary bg-primary/10 font-medium text-primary"
                          : "border-border text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {TAB_LABELS[tab]}
                    </button>
                  ))}
                </div>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              {visiblePrimaryTabs.length > 0 && (
                <form className="space-y-4" onSubmit={handlePrimarySubmit}>
                  {(activeTab === "email_password" ||
                    activeTab === "email_otp" ||
                    activeTab === "magic_link") && (
                    <div className="space-y-1.5">
                      <Label htmlFor="email">邮箱</Label>
                      <Input
                        id="email"
                        type="email"
                        autoComplete="email"
                        placeholder="you@example.com"
                        required
                        value={email}
                        disabled={submitting}
                        onChange={(e) => setEmail(e.target.value)}
                      />
                    </div>
                  )}

                  {activeTab === "username_password" && (
                    <div className="space-y-1.5">
                      <Label htmlFor="username">用户名</Label>
                      <div className="relative">
                        <UserRound className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          id="username"
                          autoComplete="username"
                          placeholder="请输入用户名（3-30 位字母数字下划线）"
                          className="pl-8"
                          required
                          value={username}
                          disabled={submitting}
                          onChange={(e) => setUsername(e.target.value)}
                        />
                      </div>
                    </div>
                  )}

                  {activeTab === "phone_otp" && (
                    <div className="space-y-1.5">
                      <Label htmlFor="phone">手机号</Label>
                      <div className="relative">
                        <Smartphone className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          id="phone"
                          type="tel"
                          autoComplete="tel"
                          placeholder="+8613800138000"
                          className="pl-8"
                          required
                          value={phoneNumber}
                          disabled={submitting}
                          onChange={(e) => setPhoneNumber(e.target.value)}
                        />
                      </div>
                    </div>
                  )}

                  {(activeTab === "email_password" || activeTab === "username_password") && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <Label htmlFor="password">密码</Label>
                        {activeTab === "email_password" && (
                          <a
                            href={`/forgot-password${window.location.search}`}
                            className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                          >
                            忘记密码
                          </a>
                        )}
                      </div>
                      <div className="relative">
                        <Input
                          id="password"
                          type={showPassword ? "text" : "password"}
                          autoComplete="current-password"
                          minLength={12}
                          maxLength={128}
                          required
                          aria-describedby="login-password-hint"
                          className="pr-9"
                          value={password}
                          disabled={submitting}
                          onChange={(e) => setPassword(e.target.value)}
                        />
                        <button
                          type="button"
                          aria-label={showPassword ? "隐藏密码" : "显示密码"}
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                        >
                          {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                        </button>
                      </div>
                      <p id="login-password-hint" className="text-[11px] text-muted-foreground">
                        密码长度要求 12–128 位
                      </p>
                    </div>
                  )}

                  {(activeTab === "phone_otp" || activeTab === "email_otp") && otpSent && (
                    <div className="space-y-1.5">
                      <Label htmlFor="login-otp">6 位验证码</Label>
                      <Input
                        id="login-otp"
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="000000"
                        required
                        value={otpCode}
                        disabled={submitting}
                        onChange={(e) => setOtpCode(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
                      />
                    </div>
                  )}

                  {config?.turnstile.enabled && activeTab === "email_password" && (
                    <div className="space-y-1.5">
                      <Label htmlFor="turnstile-token" className="text-xs">
                        人机验证令牌（Turnstile）
                      </Label>
                      <Input
                        id="turnstile-token"
                        placeholder="已完成人机校验时自动填入"
                        value={captchaToken}
                        onChange={(e) => setCaptchaToken(e.target.value)}
                      />
                    </div>
                  )}

                  {error && (
                    <div
                      role="alert"
                      aria-live="polite"
                      className="space-y-2 rounded-sm border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                    >
                      <div>{error}</div>
                      {errorCode === "EMAIL_NOT_VERIFIED" && (
                        <button
                          type="button"
                          disabled={resending}
                          onClick={async () => {
                            setResending(true);
                            setResendNote("");
                            const res = await resendVerificationEmail(email.trim());
                            setResending(false);
                            setResendNote(
                              res.ok ? "已重新发送验证邮件，请查收邮箱。" : res.message,
                            );
                          }}
                          className="font-medium underline underline-offset-4 hover:text-foreground"
                        >
                          {resending ? "正在重发验证邮件…" : "重新发送验证邮件"}
                        </button>
                      )}
                    </div>
                  )}

                  {resendNote && (
                    <div
                      role="status"
                      className="rounded-sm border border-border bg-muted/40 px-3 py-2 text-xs text-foreground"
                    >
                      {resendNote}
                    </div>
                  )}

                  <Button type="submit" className="w-full" disabled={submitting}>
                    {submitting
                      ? "处理中…"
                      : activeTab === "magic_link"
                        ? "发送免密登录链接"
                        : (activeTab === "phone_otp" || activeTab === "email_otp") && !otpSent
                          ? "发送验证码"
                          : "登录"}
                  </Button>
                </form>
              )}

              {visiblePrimaryTabs.length === 0 && error && (
                <div
                  role="alert"
                  className="rounded-sm border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                >
                  {error}
                </div>
              )}

              {(passkeyEnabled || enabledSocialButtons.length > 0 || anonymousEnabled) && (
                <div className="space-y-2 border-t border-border pt-3">
                  {passkeyEnabled && (
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full"
                      disabled={submitting}
                      onClick={() => void handlePasskeySignIn()}
                    >
                      <Fingerprint className="mr-2 size-4" aria-hidden="true" />
                      使用 Passkey 通行密钥登录
                    </Button>
                  )}

                  {enabledSocialButtons.map((btn) => (
                    <Button
                      key={btn.id}
                      type="button"
                      variant="outline"
                      className="w-full"
                      disabled={submitting}
                      onClick={() => void handleSocialClick(btn.id, btn.methodKey)}
                    >
                      使用 {btn.label} 登录
                    </Button>
                  ))}

                  {anonymousEnabled && (
                    <Button
                      type="button"
                      variant="ghost"
                      className="w-full text-xs text-muted-foreground"
                      disabled={submitting}
                      onClick={() => void handleAnonymousSignIn()}
                    >
                      <Mail className="mr-1.5 size-3.5" aria-hidden="true" />
                      匿名体验登录
                    </Button>
                  )}
                </div>
              )}

              <div className="text-center text-xs text-muted-foreground">
                还没有账号？{" "}
                <a
                  href={`/sign-up${window.location.search}`}
                  className="font-medium text-foreground underline underline-offset-4"
                >
                  立即注册
                </a>
              </div>
            </CardContent>
          </>
        )}
      </Card>
    </AuthShell>
  );
}
