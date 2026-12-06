import type { FormEvent } from "react";
import { Button, Input, Label } from "@idp/ui";
import { Eye, EyeOff, Smartphone, UserRound } from "lucide-react";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";

export type ActiveLoginTab =
  | "email_password"
  | "username_password"
  | "phone_otp"
  | "email_otp"
  | "magic_link";

export const LOGIN_TAB_LABELS: Record<ActiveLoginTab, string> = {
  email_password: "邮箱登录",
  username_password: "用户名",
  phone_otp: "手机验证码",
  email_otp: "邮箱验证码",
  magic_link: "免密链接",
};

export interface PrimaryLoginFormProps {
  activeTab: ActiveLoginTab;
  email: string;
  username: string;
  password: string;
  showPassword: boolean;
  phoneNumber: string;
  otpCode: string;
  otpSent: boolean;
  turnstileEnabled: boolean;
  captchaToken: string;
  error: string;
  errorCode: string;
  resendNote: string;
  resending: boolean;
  submitting: boolean;
  onEmailChange: (v: string) => void;
  onUsernameChange: (v: string) => void;
  onPasswordChange: (v: string) => void;
  onTogglePassword: () => void;
  onPhoneChange: (v: string) => void;
  onOtpCodeChange: (v: string) => void;
  onCaptchaTokenChange: (v: string) => void;
  onResendVerification: () => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
}

export function PrimaryLoginForm({
  activeTab,
  email,
  username,
  password,
  showPassword,
  phoneNumber,
  otpCode,
  otpSent,
  turnstileEnabled,
  captchaToken,
  error,
  errorCode,
  resendNote,
  resending,
  submitting,
  onEmailChange,
  onUsernameChange,
  onPasswordChange,
  onTogglePassword,
  onPhoneChange,
  onOtpCodeChange,
  onCaptchaTokenChange,
  onResendVerification,
  onSubmit,
}: PrimaryLoginFormProps) {
  return (
    <form className="space-y-4" onSubmit={onSubmit}>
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
            onChange={(e) => onEmailChange(e.target.value)}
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
              onChange={(e) => onUsernameChange(e.target.value)}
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
              className="pl-8 font-mono tabular-nums"
              required
              value={phoneNumber}
              disabled={submitting}
              onChange={(e) => onPhoneChange(e.target.value)}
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
                href={`${withPortalPrefix(PORTAL_ROUTES.forgotPassword)}${window.location.search}`}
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
              minLength={8}
              maxLength={128}
              required
              aria-describedby="login-password-hint"
              className="pr-9"
              value={password}
              disabled={submitting}
              onChange={(e) => onPasswordChange(e.target.value)}
            />
            <button
              type="button"
              aria-label={showPassword ? "隐藏密码" : "显示密码"}
              onClick={onTogglePassword}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          <p id="login-password-hint" className="text-xs text-muted-foreground">
            密码长度要求 8–128 位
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
            className="font-mono tabular-nums"
            value={otpCode}
            disabled={submitting}
            onChange={(e) => onOtpCodeChange(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
          />
        </div>
      )}

      {turnstileEnabled && activeTab === "email_password" && (
        <div className="space-y-1.5">
          <Label htmlFor="turnstile-token" className="text-xs">
            人机验证令牌（Turnstile）
          </Label>
          <Input
            id="turnstile-token"
            placeholder="已完成人机校验时自动填入"
            value={captchaToken}
            onChange={(e) => onCaptchaTokenChange(e.target.value)}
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
              onClick={onResendVerification}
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
          className="rounded-md border border-border bg-[var(--surface-header)] px-3 py-2 text-xs text-foreground"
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
  );
}
