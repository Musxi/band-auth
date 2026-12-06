import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
} from "react";
import {
  createBandAuthClient,
  type BandAuthClient,
  type BrandingResponse,
  type LoginMethod,
  type PublicLoginMethodsResponse,
  type SessionPayload,
} from "@band-auth/js";
import { cn } from "./class-names.js";
import { resolveLocalization } from "./i18n.js";
import { resolveThemeCssVariables } from "./styles.js";
import type {
  BandAuthContextValue,
  BandAuthProviderProps,
  SsoDomainInfo,
  UseBrandingResult,
  UseCapabilitiesResult,
  UseSessionResult,
} from "./types.js";

const BandAuthContext = createContext<BandAuthContextValue | null>(null);

/**
 * 嵌入式身份认证上下文 Provider：
 * 自动加载 branding、loginMethods 与 session，支持 session / console / widget 三态传输模式，
 * 注入 `--idp-primary` / `--idp-radius` CSS 变量，并包裹 `.band-auth` 样式隔离根容器。
 */
export function BandAuthProvider({
  children,
  client: externalClient,
  transport,
  baseUrl,
  clientId,
  cookiePrefix,
  appearance,
  locale = "zh-CN",
  localization: localizationOverrides,
  classNames,
  capabilities: capabilitiesOverride,
  navigate,
  initialSession,
  initialBranding,
  initialLoginMethods,
  autoLoad = true,
}: BandAuthProviderProps) {
  const client = useMemo<BandAuthClient>(() => {
    if (externalClient) return externalClient;
    if (transport) {
      const resolvedClientId =
        clientId ?? (transport.kind === "session" ? transport.clientId : undefined);
      return createBandAuthClient({
        transport,
        ...(resolvedClientId ? { clientId: resolvedClientId } : {}),
        ...(cookiePrefix ? { cookiePrefix } : {}),
      });
    }
    if (!baseUrl) {
      throw new Error("<BandAuthProvider> 必须提供 client、transport 或 baseUrl 属性");
    }
    return createBandAuthClient({
      baseUrl,
      ...(clientId ? { clientId } : {}),
      ...(cookiePrefix ? { cookiePrefix } : {}),
    });
  }, [externalClient, transport, baseUrl, clientId, cookiePrefix]);

  const effectiveClientId =
    clientId ??
    (transport?.kind === "session" ? transport.clientId : undefined) ??
    client.clientId;

  const localization = useMemo(
    () => resolveLocalization(locale, localizationOverrides),
    [locale, localizationOverrides],
  );

  const [session, setSession] = useState<SessionPayload | null>(initialSession ?? null);
  const [sessionLoaded, setSessionLoaded] = useState<boolean>(initialSession !== undefined);

  const [branding, setBranding] = useState<BrandingResponse | null>(initialBranding ?? null);
  const [brandingLoaded, setBrandingLoaded] = useState<boolean>(initialBranding !== undefined);

  const [loginMethods, setLoginMethods] = useState<PublicLoginMethodsResponse | null>(
    initialLoginMethods ?? null,
  );
  const [loginMethodsLoaded, setLoginMethodsLoaded] = useState<boolean>(
    initialLoginMethods !== undefined,
  );
  const [lastLoginMethod, setLastLoginMethod] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);

  const syncLastLoginMethod = useCallback(async () => {
    if (!loginMethods?.lastLoginMethodEnabled || typeof document === "undefined") return;
    try {
      const method = await client.getLastLoginMethod();
      setLastLoginMethod(method ?? null);
    } catch {
      // ignore
    }
  }, [client, loginMethods?.lastLoginMethodEnabled]);

  const refreshSession = useCallback(async () => {
    try {
      const next = await client.getSession();
      setSession(next);
      setSessionLoaded(true);
      void syncLastLoginMethod();
      return next;
    } catch (err) {
      setSessionLoaded(true);
      setError(err instanceof Error ? err : new Error(String(err)));
      return null;
    }
  }, [client, syncLastLoginMethod]);

  const refreshBranding = useCallback(async () => {
    try {
      const next = await client.getBranding(effectiveClientId);
      setBranding(next);
      setBrandingLoaded(true);
      return next;
    } catch (err) {
      setBrandingLoaded(true);
      setError(err instanceof Error ? err : new Error(String(err)));
      return null;
    }
  }, [client, effectiveClientId]);

  const refreshLoginMethods = useCallback(async () => {
    try {
      const next = await client.getLoginMethods(effectiveClientId);
      setLoginMethods(next);
      setLoginMethodsLoaded(true);
      return next;
    } catch (err) {
      setLoginMethodsLoaded(true);
      setError(err instanceof Error ? err : new Error(String(err)));
      return null;
    }
  }, [client, effectiveClientId]);

  const signOut = useCallback(async () => {
    await client.signOut();
    setSession(null);
    setSessionLoaded(true);
    void syncLastLoginMethod();
  }, [client, syncLastLoginMethod]);

  useEffect(() => {
    if (!autoLoad) return;
    let active = true;

    const loadAll = async () => {
      const tasks: Promise<unknown>[] = [];
      if (initialBranding === undefined) {
        tasks.push(
          client
            .getBranding(effectiveClientId)
            .then((res) => {
              if (active) {
                setBranding(res);
                setBrandingLoaded(true);
              }
            })
            .catch(() => {
              if (active) setBrandingLoaded(true);
            }),
        );
      }
      if (initialLoginMethods === undefined) {
        tasks.push(
          client
            .getLoginMethods(effectiveClientId)
            .then((res) => {
              if (active) {
                setLoginMethods(res);
                setLoginMethodsLoaded(true);
              }
            })
            .catch(() => {
              if (active) setLoginMethodsLoaded(true);
            }),
        );
      }
      if (initialSession === undefined) {
        tasks.push(
          client
            .getSession()
            .then((res) => {
              if (active) {
                setSession(res);
                setSessionLoaded(true);
              }
            })
            .catch(() => {
              if (active) setSessionLoaded(true);
            }),
        );
      }
      await Promise.all(tasks);
    };

    void loadAll();
    return () => {
      active = false;
    };
  }, [autoLoad, client, effectiveClientId, initialBranding, initialLoginMethods, initialSession]);

  useEffect(() => {
    if (!loginMethods?.lastLoginMethodEnabled || typeof document === "undefined") return;
    let active = true;
    void client
      .getLastLoginMethod()
      .then((method) => {
        if (active) setLastLoginMethod(method ?? null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [client, loginMethods?.lastLoginMethodEnabled]);

  const cssVariables = useMemo(
    () => resolveThemeCssVariables(branding, appearance),
    [branding, appearance],
  );

  // 主题 CSS 变量全部挂载在 .band-auth 容器（见下方 style={cssVariables}），避免污染宿主 :root 与暗色模式

  const value = useMemo<BandAuthContextValue>(
    () => ({
      client,
      clientId: effectiveClientId,
      transport,
      session,
      user: session?.user ?? null,
      sessionLoaded,
      branding,
      brandingLoaded,
      loginMethods,
      loginMethodsLoaded,
      capabilitiesOverride,
      lastLoginMethod,
      appearance,
      locale,
      localization,
      classNames,
      navigate,
      error,
      refreshSession,
      refreshBranding,
      refreshLoginMethods,
      signOut,
    }),
    [
      client,
      effectiveClientId,
      transport,
      session,
      sessionLoaded,
      branding,
      brandingLoaded,
      loginMethods,
      loginMethodsLoaded,
      capabilitiesOverride,
      lastLoginMethod,
      appearance,
      locale,
      localization,
      classNames,
      navigate,
      error,
      refreshSession,
      refreshBranding,
      refreshLoginMethods,
      signOut,
    ],
  );

  const hasCssVariables = Object.keys(cssVariables).length > 0;

  return (
    <BandAuthContext.Provider value={value}>
      <div
        data-band-auth-provider=""
        data-idp-provider=""
        className={cn("band-auth", appearance?.className, classNames?.root)}
        style={hasCssVariables ? (cssVariables as CSSProperties) : undefined}
      >
        {children}
      </div>
    </BandAuthContext.Provider>
  );
}

/** `BandAuthProvider` 的向后兼容别名 */
export const IdpAuthProvider = BandAuthProvider;

/**
 * 获取完整认证上下文（含 @band-auth/js 客户端、会话、品牌、登录方式与本地化词典）。
 */
export function useBandAuth(): BandAuthContextValue {
  const ctx = useContext(BandAuthContext);
  if (!ctx) {
    throw new Error("useBandAuth() / useIdpAuth() 必须在 <BandAuthProvider> / <IdpAuthProvider> 内部使用");
  }
  return ctx;
}

/** `useBandAuth` 的向后兼容别名 */
export const useIdpAuth = useBandAuth;

/**
 * 读取当前登录会话与状态。
 */
export function useSession(): UseSessionResult {
  const ctx = useBandAuth();
  return useMemo(
    () => ({
      loaded: ctx.sessionLoaded,
      isAuthenticated: Boolean(ctx.session?.user?.id),
      session: ctx.session?.session ?? null,
      user: ctx.user,
      refresh: ctx.refreshSession,
      signOut: ctx.signOut,
    }),
    [ctx.sessionLoaded, ctx.session, ctx.user, ctx.refreshSession, ctx.signOut],
  );
}

/**
 * 读取租户 / 用户池 / 应用解析后的品牌配置。
 */
export function useBranding(): UseBrandingResult {
  const ctx = useBandAuth();
  return useMemo(() => {
    const data = ctx.branding;
    const brandName =
      data?.branding?.brandName?.trim() ||
      data?.client?.displayName?.trim() ||
      ctx.loginMethods?.appName ||
      "Identity";
    return {
      loaded: ctx.brandingLoaded,
      data,
      brandName,
      logoUrl: data?.branding?.logoUrl ?? null,
      signupEnabled: Boolean(data?.signupEnabled),
      primaryColor: data?.branding?.primaryColor ?? null,
      borderRadius: data?.branding?.borderRadius ?? null,
      hidePlatformBrand: Boolean(data?.branding?.hidePlatformBrand),
      refresh: ctx.refreshBranding,
    };
  }, [ctx.branding, ctx.brandingLoaded, ctx.loginMethods, ctx.refreshBranding]);
}

/**
 * 读取当前池生效能力开关（结合 loginMethods、branding 与 Provider capabilities 覆写）。
 */
export function useCapabilities(): UseCapabilitiesResult {
  const ctx = useBandAuth();
  return useMemo(() => {
    const lm = ctx.loginMethods as
      | (PublicLoginMethodsResponse & {
          ssoDomains?: SsoDomainInfo[];
          turnstileSiteKey?: string | null;
          oneTapClientId?: string | null;
          capabilities?: Record<string, boolean>;
        })
      | null;
    const effectiveMethods: readonly LoginMethod[] = lm?.effectiveMethods ?? [];
    const ssoDomains: SsoDomainInfo[] = (lm?.ssoDomains ?? []).map((item) => {
      const normalizedDomains = Array.isArray(item.domains)
        ? item.domains
        : item.domain
          ? [item.domain]
          : [];
      const fallbackDomain = item.domain ?? normalizedDomains[0];
      return {
        ...item,
        domains: normalizedDomains,
        ...(fallbackDomain ? { domain: fallbackDomain } : {}),
      };
    });
    const caps = lm?.capabilities;
    const ov = ctx.capabilitiesOverride;

    return {
      loaded: ctx.loginMethodsLoaded,
      effectiveMethods,
      emailPassword: ov?.emailPassword ?? (effectiveMethods.length === 0 || effectiveMethods.includes("email_password")),
      username: ov?.username ?? effectiveMethods.includes("username_password"),
      phoneNumber: ov?.phoneNumber ?? (caps?.phoneNumber !== false && effectiveMethods.includes("phone_otp")),
      emailOtp: ov?.emailOtp ?? effectiveMethods.includes("email_otp"),
      magicLink: ov?.magicLink ?? effectiveMethods.includes("magic_link"),
      passkey: ov?.passkey ?? (caps?.passkey !== false && effectiveMethods.includes("passkey")),
      wechatQr: ov?.wechatQr ?? Boolean(lm?.wechat?.enabled),
      socialProviders: ov?.socialProviders ?? (lm?.socialProviders ?? []).some((s) => s.enabled),
      anonymous: ov?.anonymous ?? Boolean(lm?.anonymousEnabled),
      oneTap: ov?.oneTap ?? Boolean(lm?.oneTapEnabled),
      oneTapClientId: ov?.oneTapClientId ?? lm?.oneTapClientId ?? null,
      lastLoginMethod: ov?.lastLoginMethod ?? Boolean(lm?.lastLoginMethodEnabled),
      captcha: ov?.captcha ?? Boolean(lm?.turnstile?.enabled),
      turnstileSiteKey: ov?.turnstileSiteKey ?? lm?.turnstile?.siteKey ?? lm?.turnstileSiteKey ?? null,
      sso: ov?.sso ?? (caps?.sso !== false && ssoDomains.length > 0),
      ssoDomains: ov?.ssoDomains ?? ssoDomains,
      organization: ov?.organization ?? (caps?.organization !== false),
      apiKey: ov?.apiKey ?? (caps?.apiKey !== false),
      deviceAuthorization: ov?.deviceAuthorization ?? (caps?.deviceAuthorization !== false),
      twoFactor: ov?.twoFactor ?? (caps?.twoFactor !== false),
      signupEnabled: ov?.signupEnabled ?? Boolean(ctx.branding?.signupEnabled),
    };
  }, [ctx.loginMethods, ctx.loginMethodsLoaded, ctx.branding, ctx.capabilitiesOverride]);
}

/**
 * 读取当前本地化语言与词典。
 */
export function useLocalization() {
  const ctx = useBandAuth();
  return useMemo(
    () => ({
      locale: ctx.locale,
      localization: ctx.localization,
    }),
    [ctx.locale, ctx.localization],
  );
}
