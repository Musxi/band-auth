export type SignInTab =
  | "email_password"
  | "username_password"
  | "email_otp"
  | "phone_otp"
  | "magic_link";

export type IdentifierKind = "email" | "phone" | "username" | "empty";

export const ALL_FORM_METHODS: SignInTab[] = [
  "email_password",
  "username_password",
  "email_otp",
  "phone_otp",
  "magic_link",
];

const TAB_LAST_LOGIN_ALIASES: Record<SignInTab, readonly string[]> = {
  email_password: ["email", "email_password"],
  username_password: ["username", "username_password"],
  email_otp: ["email-otp", "email_otp"],
  phone_otp: ["phone-number", "phone", "phone_otp"],
  magic_link: ["magic-link", "magic_link"],
};

export function isTabLastUsed(tab: SignInTab, lastLoginMethod: string | null): boolean {
  if (!lastLoginMethod) return false;
  return TAB_LAST_LOGIN_ALIASES[tab].includes(lastLoginMethod);
}

export function pickDefaultStep2Method(
  candidates: readonly SignInTab[],
  lastLoginMethod: string | null,
  lastLoginEnabled: boolean,
): SignInTab {
  if (lastLoginEnabled && lastLoginMethod) {
    const matched = candidates.find((tab) => isTabLastUsed(tab, lastLoginMethod));
    if (matched) return matched;
  }
  return candidates[0] ?? "email_password";
}

const PHONE_CANDIDATE_RE = /^\+?\d[\d\s-]{6,}$/;

const EMAIL_METHODS: readonly SignInTab[] = ["email_password", "email_otp", "magic_link"];
const PHONE_METHODS: readonly SignInTab[] = ["phone_otp"];
const USERNAME_METHODS: readonly SignInTab[] = ["username_password"];

/**
 * 纯本地标识符格式识别（防枚举，绝不触发网络探测请求）：
 * 含 `@` 视为邮箱，匹配 `^\+?\d[\d\s-]{6,}$` 且包含至少 7 位数字视为手机号，其余非空输入视为用户名。
 */
export function detectIdentifierKind(raw: string): IdentifierKind {
  const trimmed = raw.trim();
  if (!trimmed) return "empty";
  if (trimmed.includes("@")) return "email";
  if (PHONE_CANDIDATE_RE.test(trimmed)) {
    const digits = trimmed.replace(/\D/g, "");
    if (digits.length >= 7) return "phone";
  }
  return "username";
}

/**
 * 按标识符格式与当前池公开表单策略匹配 Step 2 可用凭证方式，保持原有策略优先级顺序。
 */
export function resolveMethodsForIdentifier(
  kind: IdentifierKind,
  enabledFormMethods: readonly SignInTab[],
): SignInTab[] {
  if (enabledFormMethods.length === 0) return [];
  if (kind === "empty") return [...enabledFormMethods];

  if (kind === "email") {
    const matched = enabledFormMethods.filter((method) => EMAIL_METHODS.includes(method));
    if (matched.length > 0) return matched;
    if (enabledFormMethods.includes("username_password")) return ["username_password"];
    return [...enabledFormMethods];
  }

  if (kind === "phone") {
    const matched = enabledFormMethods.filter((method) => PHONE_METHODS.includes(method));
    if (matched.length > 0) return matched;
    if (enabledFormMethods.includes("username_password")) return ["username_password"];
    return [...enabledFormMethods];
  }

  const matched = enabledFormMethods.filter((method) => USERNAME_METHODS.includes(method));
  if (matched.length > 0) return matched;
  return [...enabledFormMethods];
}
