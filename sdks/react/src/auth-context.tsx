import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  createBandAuthClient,
  isValidLoginPolicy,
  type BandAuthClient,
  type BrandingConfig,
  type BrandingResponse,
  type LoginMethod,
  type PublicLoginMethodsResponse,
  type SessionPayload,
} from "@band-auth/js";
import { completeOAuthPopupIfPresent } from "./auth/oauth-popup.js";
import { cn } from "./class-names.js";
import { resolveLocalization } from "./i18n.js";
import { broadcastAuthLifecycleEvent, useAuthLifecycleChannel } from "./lifecycle-channel.js";
import { resolvePublicAssetUrl } from "./safe-url.js";
import { normalizeThemeSpecTokens, resolveThemeCssVariables } from "./styles.js";
import { resolveBaThemeAttribute, resolveEffectiveDarkTheme } from "./theme-mode.js";
import type {
  BandAuthContextValue,
  BandAuthProviderProps,
  SsoDomainInfo,
  UseBrandingResult,
  UseCapabilitiesResult,
  UseSessionResult,
} from "./types.js";

const BandAuthContext = createContext<BandAuthContextValue | null>(null);

function mergeBrandingWithFallback(
  server: BrandingResponse | null,
  fallback: BrandingResponse | null,
): BrandingResponse | null {
  if (!server || !fallback) return server ?? fallback;
  const base = fallback.branding as unknown as Record<string, unknown>;
  const branding: Record<string, unknown> = { ...base, ...(server.branding as unknown as Record<string, unknown>) };
  for (const key in branding) {
    const value = branding[key];
    if (value == null || value === "" || (typeof value === "object" && !Object.values(value).some(Boolean))) {
      branding[key] = base[key];
    }
  }
  return { ...server, branding: branding as unknown as BrandingResponse["branding"] };
}

function mergeObjectField<T extends Record<string, unknown>>(
  base: T | null | undefined,
  override: Partial<T> | null | undefined,
): T | null | undefined {
  if (override === undefined) return base;
  if (override === null) return null;
  if (!base) return override as T;
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (value !== undefined) merged[key] = value;
  }
  return merged as T;
}

function mergeThemeSpecTokens(
  base: BrandingConfig["theme"] | null | undefined,
  override: Partial<NonNullable<BrandingConfig["theme"]>>,
): NonNullable<BrandingConfig["theme"]> {
  const merged: Record<string, unknown> = { ...(base ?? {}), ...override };
  for (const key of ["color", "colorDark", "layout"] as const) {
    const baseGroup = base?.[key] as Record<string, unknown> | null | undefined;
    const overrideGroup = override[key] as Record<string, unknown> | null | undefined;
    if (baseGroup || overrideGroup) {
      merged[key] = {
        ...(baseGroup ?? {}),
        ...Object.fromEntries(
          Object.entries(overrideGroup ?? {}).filter(([, value]) => value !== undefined && value !== null),
        ),
      };
    }
  }
  return merged as NonNullable<BrandingConfig["theme"]>;
}

function applyBrandingFields(
  source: BrandingConfig,
  override: Partial<BrandingConfig>,
): BrandingConfig {
  const next: BrandingConfig = { ...source };
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined) continue;
    if (key === "theme") {
      if (value === null) {
        next.theme = null;
        continue;
      }
      const normalized = normalizeThemeSpecTokens(value);
      if (!normalized) continue;
      next.theme = mergeThemeSpecTokens(source.theme, normalized);
      continue;
    }
    if (key === "copy" || key === "legalLinks" || key === "loading") {
      (next as unknown as Record<string, unknown>)[key] = mergeObjectField(
        source[key as keyof BrandingConfig] as Record<string, unknown> | null | undefined,
        value as Record<string, unknown> | null | undefined,
      );
    } else {
      (next as unknown as Record<string, unknown>)[key] = value;
    }
  }
  return next;
}

function applyBrandingOverride(
  base: BrandingResponse | null,
  override?: Partial<BrandingConfig> | null,
): BrandingResponse | null {
  if (!override || Object.keys(override).length === 0) return base;
  if (!base) {
    const next = applyBrandingFields({ hidePlatformBrand: false }, override);
    return {
      mode: "platform",
      tenantId: "",
      tenantSlug: "",
      poolId: "",
      poolSlug: "",
      signupEnabled: false,
      loginUiMode: "hosted",
      client: null,
      branding: next,
    };
  }
  return { ...base, branding: applyBrandingFields(base.branding, override) };
}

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
  brandingOverride,
  hidePlatformBrand,
  themeMode,
  locale = "zh-CN",
  localization: localizationOverrides,
  classNames,
  capabilities: capabilitiesOverride,
  navigate,
  initialSession,
  initialBranding,
  initialLoginMethods,
  autoLoad = true,
  loadingFallback,
}: BandAuthProviderProps) {
  const client = useMemo<BandAuthClient>(() => {
    if (externalClient) return externalClient;
    if (!transport && !baseUrl) throw new Error("client, transport, or baseUrl required");
    const cfg: Record<string, unknown> = transport ? { transport } : { baseUrl: baseUrl! };
    const resolvedId = clientId ?? (transport?.kind === "session" ? transport.clientId : undefined);
    if (resolvedId) cfg.clientId = resolvedId;
    if (cookiePrefix) cfg.cookiePrefix = cookiePrefix;
    return createBandAuthClient(cfg as unknown as Parameters<typeof createBandAuthClient>[0]);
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

  const policyScope = useMemo(() => ({ client, effectiveClientId, initialLoginMethods }),
    [client, effectiveClientId, initialLoginMethods]);
  const seed = isValidLoginPolicy(initialLoginMethods, effectiveClientId) ? initialLoginMethods : null;
  const [policy, setPolicy] = useState({ scope: policyScope, data: seed });
  const loginMethods = policy.scope === policyScope ? policy.data : seed;
  const [policyLoaded, setLoginMethodsLoaded] = useState(Boolean(seed) || initialLoginMethods === null);
  const loginMethodsLoaded = policy.scope === policyScope ? policyLoaded : Boolean(seed);
  const [lastLoginMethod, setLastLoginMethod] = useState<string | null>(null);
  const [brandingError, setBrandingError] = useState<Error | null>(null);
  const [loginMethodsError, setLoginMethodsError] = useState<Error | null>(null);
  const [sessionError, setSessionError] = useState<Error | null>(null);
  const error = brandingError ?? loginMethodsError ?? sessionError;
  const sessionSeqRef = useRef(0);
  const brandingSeqRef = useRef(0);
  const loginMethodsSeqRef = useRef(0);

  const syncLastLoginMethod = useCallback(async () => {
    if (!loginMethods?.lastLoginMethodEnabled || typeof document === "undefined") return;
    try {
      const method = await client.getLastLoginMethod();
      setLastLoginMethod(method ?? null);
    } catch {
      // 上次登录方式仅为增强提示，读取失败不影响登录主流程
    }
  }, [client, loginMethods?.lastLoginMethodEnabled]);
  const loadResource = async <T,>(
    fetcher: () => Promise<T>,
    setData: (value: T) => void,
    setLoaded: (loaded: boolean) => void,
    setResError: (err: Error | null) => void,
    seqRef: { current: number },
    after?: () => void,
    options?: { preserveLoaded?: boolean },
  ): Promise<T | null> => {
    const seq = ++seqRef.current;
    setResError(null);
    if (!options?.preserveLoaded) setLoaded(false);
    try {
      const next = await fetcher();
      if (seq !== seqRef.current) return null;
      setData(next);
      setLoaded(true);
      after?.();
      return next;
    } catch (err) {
      if (seq !== seqRef.current) return null;
      setLoaded(true);
      setResError(err instanceof Error ? err : new Error(String(err)));
      return null;
    }
  };

  const refreshSession = useCallback(
    () => loadResource(() => client.getSession(), setSession, setSessionLoaded, setSessionError, sessionSeqRef, () => void syncLastLoginMethod(), { preserveLoaded: true }),
    [client, syncLastLoginMethod],
  );
  const refreshBranding = useCallback(
    () => loadResource(() => client.getBranding(effectiveClientId), (next) => setBranding(mergeBrandingWithFallback(next, initialBranding ?? null)), setBrandingLoaded, setBrandingError, brandingSeqRef),
    [client, effectiveClientId, initialBranding],
  );
  const refreshLoginMethods = useCallback(
    () => {
      setPolicy({ scope: policyScope, data: null });
      return loadResource(async () => {
        const data = await client.getLoginMethods(effectiveClientId);
        if (!isValidLoginPolicy(data, effectiveClientId)) throw new Error("INVALID_LOGIN_METHODS");
        return data;
      }, (data) => setPolicy({ scope: policyScope, data }), setLoginMethodsLoaded,
      setLoginMethodsError, loginMethodsSeqRef);
    },
    [client, effectiveClientId, policyScope],
  );

  const resetPolicy = useCallback(() => {
    loginMethodsSeqRef.current += 1;
    client.invalidateLoginMethods?.();
    setPolicy({ scope: policyScope, data: null });
    setLoginMethodsLoaded(false);
    if (autoLoad) void refreshLoginMethods();
  }, [client, policyScope, autoLoad, refreshLoginMethods]);

  const signOut = useCallback(async () => {
    const prevSub = session?.user?.id;
    await client.signOut();
    resetPolicy();
    sessionSeqRef.current += 1;
    setSession(null);
    setSessionLoaded(true);
    setSessionError(null);
    broadcastAuthLifecycleEvent({ type: "AUTH_LOGOUT", sub: prevSub });
    void syncLastLoginMethod();
  }, [client, session?.user?.id, syncLastLoginMethod, resetPolicy]);

  useEffect(() => {
    completeOAuthPopupIfPresent();
  }, []);

  useAuthLifecycleChannel({
    onLogout: () => {
      sessionSeqRef.current += 1;
      resetPolicy();
      setSession(null);
      setSessionLoaded(true);
    },
    onLogin: () => {
      void refreshSession();
    },
    onAccountSwitched: () => {
      void refreshSession();
    },
  });

  useEffect(() => {
    if (!autoLoad) return;
    if (initialBranding === undefined) void refreshBranding();

    if (initialSession === undefined) void refreshSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLoad, client, effectiveClientId, initialBranding, initialSession]);

  useEffect(() => {
    setPolicy({ scope: policyScope, data: seed });
    setLoginMethodsError(null);
    setLoginMethodsLoaded(Boolean(seed) || initialLoginMethods === null);
    if (autoLoad && !seed) void refreshLoginMethods();
    return () => { loginMethodsSeqRef.current += 1; };
  }, [policyScope, seed, initialLoginMethods, autoLoad, refreshLoginMethods]);

  useEffect(() => {
    void syncLastLoginMethod();
  }, [syncLastLoginMethod]);

  const effectiveBranding = useMemo(
    () => applyBrandingOverride(branding, brandingOverride),
    [branding, brandingOverride],
  );

  const rootRef = useRef<HTMLDivElement | null>(null);
  const darkMode = effectiveBranding?.branding?.darkMode;
  const themeSpecMode = effectiveBranding?.branding?.theme?.mode;
  const effectiveDarkMode =
    themeMode === "light" || themeMode === "dark"
      ? themeMode
      : themeSpecMode === "light" || themeSpecMode === "dark"
        ? themeSpecMode
        : darkMode;
  const baTheme = resolveBaThemeAttribute(effectiveDarkMode);
  const classTokens = useMemo(
    () => [appearance?.className, classNames?.root] as const,
    [appearance?.className, classNames?.root],
  );
  const [isDarkTheme, setIsDarkTheme] = useState<boolean>(() =>
    resolveEffectiveDarkTheme({ darkMode: effectiveDarkMode, classTokens }),
  );

  useEffect(() => {
    const update = () =>
      setIsDarkTheme(resolveEffectiveDarkTheme({ darkMode: effectiveDarkMode, classTokens, hostEl: rootRef.current }));
    update();
    const observer =
      typeof document !== "undefined" && typeof MutationObserver !== "undefined"
        ? new MutationObserver(update)
        : null;
    if (observer && typeof document !== "undefined") {
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    }
    return () => {
      observer?.disconnect();
    };
  }, [effectiveDarkMode, classTokens]);

  const cssVariables = useMemo(
    () => resolveThemeCssVariables(effectiveBranding, appearance, isDarkTheme),
    [effectiveBranding, appearance, isDarkTheme],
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
      branding: effectiveBranding,
      brandingLoaded,
      loginMethods,
      loginMethodsLoaded,
      capabilitiesOverride,
      lastLoginMethod,
      appearance,
      hidePlatformBrandOverride: hidePlatformBrand,
      themeModeOverride: themeMode,
      isDarkTheme,
      locale,
      localization,
      classNames,
      navigate,
      loadingFallback,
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
      effectiveBranding,
      brandingLoaded,
      loginMethods,
      loginMethodsLoaded,
      capabilitiesOverride,
      lastLoginMethod,
      appearance,
      hidePlatformBrand,
      themeMode,
      isDarkTheme,
      locale,
      localization,
      classNames,
      navigate,
      loadingFallback,
      error,
      refreshSession,
      refreshBranding,
      refreshLoginMethods,
      signOut,
    ],
  );

  const hasCssVariables = Object.keys(cssVariables).length > 0;
  const isTenantNeutral = hidePlatformBrand ?? Boolean(effectiveBranding?.branding?.hidePlatformBrand);

  return (
    <BandAuthContext.Provider value={value}>
      <div
        ref={rootRef}
        data-band-auth-provider=""
        data-idp-provider=""
        data-ba-theme={baTheme}
        data-tenant-neutral={isTenantNeutral ? "" : undefined}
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
    throw new Error("Need BandAuthProvider / IdpAuthProvider");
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
    const b = data?.branding;
    const brandName =
      b?.brandName?.trim() ||
      data?.client?.displayName?.trim() ||
      ctx.loginMethods?.appName ||
      "Identity";
    return {
      loaded: ctx.brandingLoaded,
      data,
      brandName,
      logoUrl: resolvePublicAssetUrl(b?.logoUrl),
      signupEnabled: Boolean(data?.signupEnabled),
      primaryColor: b?.primaryColor ?? null,
      borderRadius: b?.borderRadius ?? null,
      hidePlatformBrand: ctx.hidePlatformBrandOverride ?? Boolean(b?.hidePlatformBrand),
      copy: b?.copy ?? {},
      loading: b?.loading ?? undefined,
      refresh: ctx.refreshBranding,
    };
  }, [ctx.branding, ctx.brandingLoaded, ctx.hidePlatformBrandOverride, ctx.loginMethods, ctx.refreshBranding]);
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
      const domains = Array.isArray(item.domains) ? item.domains : item.domain ? [item.domain] : [];
      const domain = item.domain ?? domains[0];
      const out: SsoDomainInfo = { ...item, domains };
      if (domain) out.domain = domain;
      return out;
    });
    const caps = lm?.capabilities;
    const ov = ctx.capabilitiesOverride;
    const has = (m: LoginMethod) => effectiveMethods.includes(m);
    const capOn = (k: string) => caps?.[k] !== false;

    const result: UseCapabilitiesResult = {
      loaded: ctx.loginMethodsLoaded,
      effectiveMethods,
      emailPassword: has("email_password"),
      username: has("username_password"),
      phoneNumber: capOn("phoneNumber") && has("phone_otp"),
      emailOtp: has("email_otp"),
      magicLink: has("magic_link"),
      passkey: capOn("passkey") && has("passkey"),
      wechatQr: Boolean(lm?.wechat?.enabled),
      socialProviders: (lm?.socialProviders ?? []).some((s) => s.enabled),
      anonymous: Boolean(lm?.anonymousEnabled),
      oneTap: Boolean(lm?.oneTapEnabled),
      oneTapClientId: lm?.oneTapClientId ?? null,
      lastLoginMethod: Boolean(lm?.lastLoginMethodEnabled),
      captcha: Boolean(lm?.turnstile?.enabled),
      turnstileSiteKey: lm?.turnstile?.siteKey ?? lm?.turnstileSiteKey ?? null,
      sso: capOn("sso") && ssoDomains.length > 0,
      ssoDomains,
      organization: capOn("organization"),
      apiKey: capOn("apiKey"),
      deviceAuthorization: capOn("deviceAuthorization"),
      twoFactor: capOn("twoFactor"),
      signupEnabled: Boolean(ctx.branding?.signupEnabled),
    };
    if (ov) {
      for (const [k, v] of Object.entries(ov)) {
        if (v !== undefined) (result as unknown as Record<string, unknown>)[k] = v;
      }
    }
    return result;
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
