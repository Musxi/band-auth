import type { BrandingConfig, BrandingResponse, PublicLoginMethodsResponse } from "./types.js";

type Locale = "en-US" | "zh-CN";

export function loginLocale(requested?: string | null, fallback?: Locale, browser: readonly string[] = []): Locale {
  for (const tag of [...(requested ?? "").split(/\s+/), fallback, ...browser]) {
    if (/^en(-us)?$/i.test(tag ?? "")) return "en-US";
    if (/^zh(-cn|-hans)?$/i.test(tag ?? "")) return "zh-CN";
  }
  return "zh-CN";
}

export function loginContext(data?: BrandingResponse | null, methods?: PublicLoginMethodsResponse | null) {
  const target = methods?.siteName?.trim();
  if (!target || !methods?.clientId || methods.clientMatched === false) return { relation: "none" as const };
  const client = data?.client;
  const same = client?.clientId === methods.clientId && client.displayName.trim() === target
    && data?.branding.brandName?.trim() === target;
  return { target, relation: same ? "same" as const : "cross" as const };
}

interface LoginInput extends Partial<Pick<BrandingConfig, "logoType" | "loginTitleMode" | "loginSubtitleMode">> {
  locale: Locale;
  brand?: string | null;
  logoVisible: boolean;
  target?: string | null;
  relation: "same" | "none" | "cross";
  loginTitle?: string | null;
  loginSubtitle?: string | null;
  messages?: { title: string; subtitle: string; signInButton: string };
}

export function resolveLoginPresentation(input: LoginInput) {
  const { brand, target, messages } = input;
  const en = input.locale === "en-US";
  const action = messages?.signInButton || (en ? "Sign in" : "登录");
  const wordmark = input.logoVisible && input.logoType === "wordmark";
  const custom = input.loginTitle?.trim();
  const branded = brand && (!wordmark || input.loginTitleMode === "branded");
  const title = custom || (branded
    ? (messages?.title || (en ? "Sign in to {brandName}" : "登录 {brandName}")).replaceAll("{brandName}", () => brand)
    : action);
  const subtitle = input.loginSubtitle?.trim() || (input.relation === "none" && input.loginSubtitleMode !== "hidden"
    ? (messages?.subtitle || (en ? "Verify your identity to continue" : "请验证身份以继续访问应用")).replaceAll("{brandName}", () => brand || "")
    : null);
  const destination = input.relation === "cross" && target
    ? (en ? "Continue to " + target + " after signing in" : "登录后继续前往 " + target) : null;
  return {
    title, subtitle, destination,
    hostedDocumentTitle: custom || (brand ? action + " · " + brand : action),
    modalDocumentTitleChanged: false,
    brandLine: custom && brand && !wordmark && !custom.includes(brand) ? brand : null,
    logoAlt: wordmark && brand && !title.includes(brand) ? brand : "",
  };
}

export function loginCopy(config: Partial<BrandingConfig> | undefined, locale: Locale) {
  return { ...config?.copy, ...config?.localizedCopy?.[locale] };
}

export function requestedLoginLocale(params: URLSearchParams) {
  const direct = params.get("ui_locales");
  if (direct) return direct;
  const nested = params.get("oauth_query") || "";
  return new URLSearchParams(nested.slice(nested.indexOf("?") + 1)).get("ui_locales");
}

export function loginHeader(auth: {
  branding: BrandingResponse | null;
  loginMethods: PublicLoginMethodsResponse | null;
  locale: Locale;
  localization: { signIn: NonNullable<LoginInput["messages"]> };
}, brand: string, logoVisible: boolean) {
  return resolveLoginPresentation({
    ...auth.branding?.branding,
    ...loginCopy(auth.branding?.branding, auth.locale),
    ...loginContext(auth.branding, auth.loginMethods),
    locale: auth.locale, messages: auth.localization.signIn, brand, logoVisible,
  });
}
