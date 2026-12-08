import type { AuthSessionResult, LoginMethod, PublicLoginMethodsResponse } from "@band-auth/js";
import type { BandAuthResolvedLocalization } from "../i18n.js";
import { detectIdentifierKind, type IdentifierKind, type SignInTab } from "./identifier-detector.js";

export type PrimarySignInMode = "password" | "otp";
export type ResolvedFormMode = PrimarySignInMode | "magic_link";

export interface IdentifierFieldDescriptor {
  label: string;
  placeholder: string;
  autoComplete: "username";
  inputType: "text";
  inputMode?: "text" | "email" | "tel";
  otpLabel: string;
  supportsEmail: boolean;
  supportsUsername: boolean;
  supportsPhone: boolean;
}

export type IdentifierActionDecision =
  | { kind: "empty" }
  | { kind: "ready"; method: "email_password" | "username_password" | "email_otp" | "phone_otp" | "magic_link"; target: string }
  | { kind: "cross_tab_hint"; targetMode: PrimarySignInMode; detectedKind: Exclude<IdentifierKind, "empty">; message: string }
  | { kind: "invalid_format" | "unsupported"; message: string };

export interface OtpTimingPolicy {
  expiresInSec: number;
  expiresMinutes: number;
  resendCooldownSec: number;
}

export interface SignInCapabilitiesSummary {
  hasEmailPassword: boolean;
  hasUsernamePassword: boolean;
  hasPasswordMode: boolean;
  hasEmailOtp: boolean;
  hasPhoneOtp: boolean;
  hasOtpMode: boolean;
  hasMagicLink: boolean;
  primaryModes: PrimarySignInMode[];
  showModeTabs: boolean;
  defaultMode: ResolvedFormMode;
}

export function summarizeSignInCapabilities(effectiveMethods: readonly LoginMethod[]): SignInCapabilitiesSummary {
  let [hasEmailPassword, hasUsernamePassword, hasEmailOtp, hasPhoneOtp, hasMagicLink] =
    (["email_password", "username_password", "email_otp", "phone_otp", "magic_link"] as const).map((k) => effectiveMethods.includes(k));
  if (!hasEmailPassword && !hasUsernamePassword && !hasEmailOtp && !hasPhoneOtp && !hasMagicLink) hasEmailPassword = true;
  const hasPasswordMode = hasEmailPassword || hasUsernamePassword;
  const hasOtpMode = hasEmailOtp || hasPhoneOtp;
  const primaryModes: PrimarySignInMode[] = [];
  if (hasPasswordMode) primaryModes.push("password");
  if (hasOtpMode) primaryModes.push("otp");
  return {
    hasEmailPassword, hasUsernamePassword, hasPasswordMode,
    hasEmailOtp, hasPhoneOtp, hasOtpMode, hasMagicLink,
    primaryModes, showModeTabs: primaryModes.length >= 2,
    defaultMode: primaryModes[0] ?? (hasMagicLink ? "magic_link" : "password"),
  };
}

export function mapInitialTabToMode(initialTab: SignInTab | undefined, s: SignInCapabilitiesSummary): ResolvedFormMode {
  if ((initialTab === "email_password" || initialTab === "username_password") && s.hasPasswordMode) return "password";
  if ((initialTab === "email_otp" || initialTab === "phone_otp") && s.hasOtpMode) return "otp";
  if (initialTab === "magic_link" && s.hasMagicLink && !s.primaryModes.length) return "magic_link";
  return s.defaultMode;
}

/** 按当前激活模式精确映射唯一账号框描述符（绝不谎称支持跨 Tab 标识） */
export function resolveIdentifierFieldDescriptor({ mode, summary: s, t }: {
  mode: ResolvedFormMode;
  summary: SignInCapabilitiesSummary;
  t: BandAuthResolvedLocalization["signIn"];
}): IdentifierFieldDescriptor {
  let [label, placeholder, inputMode, otpLabel, supportsEmail, supportsUsername, supportsPhone]: [
    string, string, "text" | "email" | "tel", string, boolean, boolean, boolean,
  ] = [t.emailLabel, t.emailPlaceholder, "email", t.otpCodeLabel, true, false, false];
  if (mode === "otp") {
    if (s.hasEmailOtp && s.hasPhoneOtp) [label, placeholder, inputMode, supportsPhone] = [t.emailOrPhoneLabel, t.emailOrPhonePlaceholder, "text", true];
    else if (s.hasPhoneOtp) [label, placeholder, inputMode, otpLabel, supportsEmail, supportsPhone] = [t.phoneLabel, t.phonePlaceholder, "tel", t.smsCodeLabel, false, true];
    else otpLabel = t.emailCodeLabel;
  } else if (mode === "password") {
    if (s.hasEmailPassword && s.hasUsernamePassword) [label, placeholder, inputMode, supportsUsername] = [t.identifierLabel, t.identifierPlaceholder, "text", true];
    else if (s.hasUsernamePassword) [label, placeholder, inputMode, supportsEmail, supportsUsername] = [t.usernameLabel, t.usernamePlaceholder, "text", false, true];
  }
  return { label, placeholder, autoComplete: "username", inputType: "text", inputMode, otpLabel, supportsEmail, supportsUsername, supportsPhone };
}

/** 纯本地格式判定与跨 Tab 智能纠偏（绝不发送探测请求） */
export function evaluateIdentifierAction({ rawIdentifier, mode, summary: s, t }: {
  rawIdentifier: string;
  mode: ResolvedFormMode;
  summary: SignInCapabilitiesSummary;
  t: BandAuthResolvedLocalization["signIn"];
}): IdentifierActionDecision {
  const target = rawIdentifier.trim();
  const kind = detectIdentifierKind(target);
  if (kind === "empty") return { kind: "empty" };
  const ready = (method: Extract<IdentifierActionDecision, { kind: "ready" }>["method"]): IdentifierActionDecision => ({ kind: "ready", method, target });
  const fail = (message: string, invalid = false): IdentifierActionDecision => ({ kind: invalid ? "invalid_format" : "unsupported", message });
  const hint = (targetMode: PrimarySignInMode, message: string): IdentifierActionDecision => ({ kind: "cross_tab_hint", targetMode, detectedKind: kind, message });

  if (mode === "magic_link") return kind === "email" ? ready("magic_link") : fail(t.invalidEmailError, true);
  if (mode === "otp") {
    if (kind === "email") return s.hasEmailOtp ? ready("email_otp") : fail(s.hasPhoneOtp ? t.invalidPhoneError : t.unsupportedIdentifierError, s.hasPhoneOtp);
    if (kind === "phone") return s.hasPhoneOtp ? ready("phone_otp") : fail(s.hasEmailOtp ? t.invalidEmailError : t.unsupportedIdentifierError, s.hasEmailOtp);
    return s.hasPasswordMode ? hint("password", t.crossTabPasswordHint) : fail(s.hasEmailOtp && s.hasPhoneOtp ? t.invalidEmailOrPhoneError : s.hasPhoneOtp ? t.invalidPhoneError : t.invalidEmailError, true);
  }
  if (kind === "phone") return s.hasPhoneOtp ? hint("otp", t.crossTabPhoneHint) : s.hasUsernamePassword ? ready("username_password") : fail(s.hasEmailPassword ? t.invalidEmailError : t.unsupportedIdentifierError);
  if (kind === "email") return s.hasEmailPassword ? ready("email_password") : s.hasEmailOtp ? hint("otp", t.crossTabEmailHint) : s.hasUsernamePassword ? ready("username_password") : fail(t.unsupportedIdentifierError);
  return s.hasUsernamePassword ? ready("username_password") : fail(s.hasEmailPassword ? t.invalidEmailError : t.unsupportedIdentifierError, s.hasEmailPassword);
}

export function resolveOtpTimingPolicy(
  lm?: Pick<PublicLoginMethodsResponse, "otpExpiresInSec" | "otpResendCooldownSec"> | null,
): OtpTimingPolicy {
  const pos = (v: unknown, fb: number) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : fb);
  const expiresInSec = pos(lm?.otpExpiresInSec, 300);
  return { expiresInSec, expiresMinutes: Math.max(1, Math.round(expiresInSec / 60)), resendCooldownSec: pos(lm?.otpResendCooldownSec, 60) };
}

export type OtpSubmitAction =
  | { kind: "send_code" }
  | { kind: "incomplete_error"; message: string }
  | { kind: "verify" };

/** OTP 提交拦截策略：未发码且空码自动发码；已发码或已有部分输入但不足 6 位时本地拦截提示 */
export function resolveOtpSubmitAction({
  otpSent,
  otpCode,
  t,
}: {
  otpSent: boolean;
  otpCode: string;
  t: Pick<BandAuthResolvedLocalization["signIn"], "incompleteOtpError">;
}): OtpSubmitAction {
  const len = otpCode.trim().length;
  if (!otpSent && len === 0) return { kind: "send_code" };
  if (len < 6) return { kind: "incomplete_error", message: t.incompleteOtpError };
  return { kind: "verify" };
}

export async function dispatchChallengeRequest(
  client: {
    request?: <T>(method: string, path: string, options?: { body?: unknown; headers?: Record<string, string> }) => Promise<T>;
    sendEmailOtp: (input: { email: string; type?: "sign-in" | "email-verification" | "forget-password" }) => Promise<unknown>;
    sendPhoneOtp: (input: { phoneNumber: string }) => Promise<unknown>;
    sendMagicLink: (input: { email: string; callbackURL?: string }) => Promise<unknown>;
  },
  kind: "email_otp" | "phone_otp" | "magic_link",
  target: string,
  captchaToken?: string,
  callbackURL?: string,
): Promise<void> {
  if (captchaToken && client.request) {
    const [path, body] = kind === "email_otp"
      ? ["/email-otp/send-verification-otp", { email: target, type: "sign-in" }]
      : kind === "phone_otp"
        ? ["/phone-number/send-otp", { phoneNumber: target }]
        : ["/sign-in/magic-link", { email: target, callbackURL }];
    await client.request("POST", path, { body, headers: { "x-captcha-response": captchaToken } });
    return;
  }
  await (kind === "email_otp"
    ? client.sendEmailOtp({ email: target, type: "sign-in" })
    : kind === "phone_otp"
      ? client.sendPhoneOtp({ phoneNumber: target })
      : client.sendMagicLink({ email: target, callbackURL }));
}

export async function executePrimarySignInRequest({ client, method, target, password, otpCode, captchaToken }: {
  client: {
    signInWithUsername: (input: { username: string; password: string; captchaToken?: string | undefined }) => Promise<AuthSessionResult>;
    signInWithEmail: (input: { email: string; password: string; captchaToken?: string | undefined }) => Promise<AuthSessionResult>;
    verifyEmailOtp: (input: { email: string; otp: string; type?: "sign-in" }) => Promise<AuthSessionResult>;
    verifyPhoneOtp: (input: { phoneNumber: string; code: string }) => Promise<AuthSessionResult>;
  };
  method: "email_password" | "username_password" | "email_otp" | "phone_otp";
  target: string;
  password: string;
  otpCode: string;
  captchaToken?: string;
}): Promise<AuthSessionResult> {
  const ct = captchaToken || undefined;
  return method === "username_password" ? client.signInWithUsername({ username: target, password, captchaToken: ct })
    : method === "email_password" ? client.signInWithEmail({ email: target, password, captchaToken: ct })
      : method === "email_otp" ? client.verifyEmailOtp({ email: target, otp: otpCode, type: "sign-in" })
        : client.verifyPhoneOtp({ phoneNumber: target, code: otpCode });
}
