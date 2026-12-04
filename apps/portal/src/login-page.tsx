import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Badge, Card, CardContent, CardHeader } from "@idp/ui";
import { AuthShell } from "@/components/auth-shell";
import {
  AlternativeMethodsPanel,
  type SocialButtonItem,
} from "@/components/login/alternative-methods-panel";
import {
  LOGIN_TAB_LABELS,
  PrimaryLoginForm,
  type ActiveLoginTab,
} from "@/components/login/primary-login-form";
import { TwoFactorChallengePanel } from "@/components/login/two-factor-challenge-panel";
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
import { useBranding } from "@/lib/branding";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

const ALL_PRIMARY_TABS: ActiveLoginTab[] = [
  "email_password",
  "username_password",
  "phone_otp",
  "email_otp",
  "magic_link",
];

/**
 * 平台统一登录页（动态渲染三层策略生效方式）。
 * 页面归属交互层；租户仅跳转与回调，不承载登录 UI。
 */
export default function LoginPage() {
  const branding = useBranding();
  const [config, setConfig] = useState<PublicLoginMethodsConfig | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveLoginTab>("email_password");
  const [lastMethod, setLastMethod] = useState<string | null>(() => getStoredLastLoginMethod());

  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [phoneNumber, setPhoneNumber] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");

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

  const [twoFactorStep, setTwoFactorStep] = useState(false);
  const [twoFactorMode, setTwoFactorMode] = useState<"totp" | "backup">("totp");
  const [twoFactorCode, setTwoFactorCode] = useState("");

  const clientId = useMemo(
    () => (typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("client_id") : null),
    [],
  );

  useEffect(() => {
    let active = true;
    void fetchPublicLoginMethods(clientId).then((res) => {
      if (!active || !res) return;
      setConfig(res);
      const availableTabs = ALL_PRIMARY_TABS.filter((t) => res.effectiveMethods.includes(t));
      if (availableTabs.length > 0 && !availableTabs.includes(activeTab)) {
        setActiveTab(availableTabs[0]!);
      }
    });
    return () => {
      active = false;
    };
  }, [clientId]);

  const effectiveMethods = config?.effectiveMethods ?? ["email_password"];
  const visiblePrimaryTabs = ALL_PRIMARY_TABS.filter((tab) => effectiveMethods.includes(tab));

  const enabledSocialButtons = useMemo<SocialButtonItem[]>(() => {
    if (!config) return [];
    const list: SocialButtonItem[] = [];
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
      completeLogin(await signInWithUsername(username.trim(), password), "username_password");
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
      completeLogin(await verifyPhoneOtp(phoneNumber, otpCode), "phone_otp");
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
      completeLogin(await signInWithEmailOtp(email, otpCode), "email_otp");
      return;
    }
    if (activeTab === "magic_link") {
      const sendRes = await sendMagicLink(email, resolvePostLoginUrl());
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
    if (res.url && !safeNavigate(res.url)) {
      setError("第三方登录跳转地址不受信任");
      setSubmitting(false);
      return;
    }
    if (!res.url) setSubmitting(false);
  }

  async function handlePasskeySignIn() {
    setError("");
    setSubmitting(true);
    completeLogin(await signInWithPasskeyCredential(), "passkey");
  }

  async function handleAnonymousSignIn() {
    setError("");
    setSubmitting(true);
    completeLogin(await signInWithAnonymous(), "anonymous");
  }

  async function handleResendVerification() {
    setResending(true);
    setResendNote("");
    const res = await resendVerificationEmail(email.trim());
    setResending(false);
    setResendNote(res.ok ? "已重新发送验证邮件，请查收邮箱。" : res.message);
  }

  const brandName =
    branding.data?.branding.brandName?.trim() ||
    (branding.hidePlatformBrand
      ? branding.brandName
      : config?.appName || branding.brandName);
  const resolvedTitle = branding.copy.loginTitle?.trim() || `登录 ${brandName}`;
  const resolvedSubtitle = config?.siteName
    ? `正在前往：${config.siteName}`
    : branding.copy.loginSubtitle?.trim() || undefined;
  const termsUrl = branding.legalLinks.termsUrl;
  const privacyUrl = branding.legalLinks.privacyUrl;

  return (
    <AuthShell
      title={resolvedTitle}
      pageTitle="登录"
      subtitle={resolvedSubtitle}
      footer={
        <div className="space-y-2">
          {branding.copy.footerText && (
            <p className="text-xs text-muted-foreground">{branding.copy.footerText}</p>
          )}
          <p>
            继续登录即代表你知晓并同意{" "}
            {termsUrl ? (
              <a
                href={termsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-4 hover:text-foreground"
              >
                服务条款
              </a>
            ) : (
              <button
                type="button"
                aria-expanded={showTerms}
                onClick={() => setShowTerms((v) => !v)}
                className="underline underline-offset-4 hover:text-foreground"
              >
                服务说明与隐私原则
              </button>
            )}
            {privacyUrl && (
              <>
                {" · "}
                <a
                  href={privacyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline underline-offset-4 hover:text-foreground"
                >
                  隐私政策
                </a>
              </>
            )}
          </p>
          {showTerms && !termsUrl && (
            <div className="rounded-md border border-border bg-background p-3 text-left text-[11px] leading-relaxed text-muted-foreground">
              {brandName} 仅提供账号认证服务，向已授权站点提供最小身份标识与必要用户信息，不存储或共享第三方站点业务数据。
            </div>
          )}
        </div>
      }
    >
      <Card>
        {twoFactorStep ? (
          <TwoFactorChallengePanel
            mode={twoFactorMode}
            code={twoFactorCode}
            error={error}
            submitting={submitting}
            onCodeChange={setTwoFactorCode}
            onToggleMode={() => {
              setTwoFactorMode((m) => (m === "totp" ? "backup" : "totp"));
              setTwoFactorCode("");
              setError("");
            }}
            onBack={() => {
              setTwoFactorStep(false);
              setTwoFactorCode("");
              setError("");
            }}
            onSubmit={handleTwoFactorSubmit}
          />
        ) : (
          <>
            <CardHeader className="space-y-2 pb-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-medium">{LOGIN_TAB_LABELS[activeTab]}</div>
                {lastHintEnabled && (
                  <Badge data-testid="last-login-method-badge" variant="secondary" className="text-[11px]">
                    上次使用：{LOGIN_TAB_LABELS[lastMethod as ActiveLoginTab] ?? lastMethod}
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
                      className={`rounded-md border px-2.5 py-1 text-xs transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === tab
                          ? "border-primary bg-primary/10 font-medium text-primary"
                          : "border-border text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {LOGIN_TAB_LABELS[tab]}
                    </button>
                  ))}
                </div>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              {visiblePrimaryTabs.length > 0 && (
                <PrimaryLoginForm
                  activeTab={activeTab}
                  email={email}
                  username={username}
                  password={password}
                  showPassword={showPassword}
                  phoneNumber={phoneNumber}
                  otpCode={otpCode}
                  otpSent={otpSent}
                  turnstileEnabled={Boolean(config?.turnstile.enabled)}
                  captchaToken={captchaToken}
                  error={error}
                  errorCode={errorCode}
                  resendNote={resendNote}
                  resending={resending}
                  submitting={submitting}
                  onEmailChange={setEmail}
                  onUsernameChange={setUsername}
                  onPasswordChange={setPassword}
                  onTogglePassword={() => setShowPassword((v) => !v)}
                  onPhoneChange={setPhoneNumber}
                  onOtpCodeChange={setOtpCode}
                  onCaptchaTokenChange={setCaptchaToken}
                  onResendVerification={() => void handleResendVerification()}
                  onSubmit={handlePrimarySubmit}
                />
              )}

              {visiblePrimaryTabs.length === 0 && error && (
                <div
                  role="alert"
                  className="rounded-sm border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                >
                  {error}
                </div>
              )}

              <AlternativeMethodsPanel
                passkeyEnabled={passkeyEnabled}
                socialButtons={enabledSocialButtons}
                anonymousEnabled={anonymousEnabled}
                submitting={submitting}
                onPasskeySignIn={() => void handlePasskeySignIn()}
                onSocialClick={(id, key) => void handleSocialClick(id, key)}
                onAnonymousSignIn={() => void handleAnonymousSignIn()}
              />

              {branding.signupEnabled && (
                <div className="text-center text-xs text-muted-foreground">
                  还没有账号？{" "}
                  <a
                    href={`${withPortalPrefix(PORTAL_ROUTES.signUp)}${window.location.search}`}
                    className="font-medium text-foreground underline underline-offset-4"
                  >
                    立即注册
                  </a>
                </div>
              )}
            </CardContent>
          </>
        )}
      </Card>
    </AuthShell>
  );
}
