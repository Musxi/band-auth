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
  createIdpClient,
  type BrandingResponse,
  type IdpClient,
  type PublicLoginMethodsResponse,
  type SessionPayload,
} from "@idp/js";
import { resolveThemeCssVariables } from "./styles.js";
import type {
  IdpAuthContextValue,
  IdpAuthProviderProps,
  UseBrandingResult,
  UseSessionResult,
} from "./types.js";

const IdpAuthContext = createContext<IdpAuthContextValue | null>(null);

/**
 * 嵌入式身份认证上下文 Provider：
 * 自动加载 branding、loginMethods 与 session，并注入 `--idp-primary` / `--idp-radius` CSS 变量。
 */
export function IdpAuthProvider({
  children,
  client: externalClient,
  baseUrl,
  clientId,
  appearance,
  initialSession,
  initialBranding,
  initialLoginMethods,
  autoLoad = true,
}: IdpAuthProviderProps) {
  const client = useMemo<IdpClient>(() => {
    if (externalClient) return externalClient;
    if (!baseUrl) {
      throw new Error("<IdpAuthProvider> 必须提供 client 或 baseUrl 属性");
    }
    return createIdpClient({ baseUrl, clientId });
  }, [externalClient, baseUrl, clientId]);

  const effectiveClientId = clientId ?? client.clientId;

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

  const [error, setError] = useState<Error | null>(null);

  const refreshSession = useCallback(async () => {
    try {
      const next = await client.getSession();
      setSession(next);
      setSessionLoaded(true);
      return next;
    } catch (err) {
      setSessionLoaded(true);
      setError(err instanceof Error ? err : new Error(String(err)));
      return null;
    }
  }, [client]);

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
  }, [client]);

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

  const cssVariables = useMemo(
    () => resolveThemeCssVariables(branding, appearance),
    [branding, appearance],
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    const prev = new Map<string, string>();
    for (const [key, val] of Object.entries(cssVariables)) {
      prev.set(key, root.style.getPropertyValue(key));
      root.style.setProperty(key, val);
    }
    return () => {
      for (const [key, oldVal] of prev.entries()) {
        if (oldVal) root.style.setProperty(key, oldVal);
        else root.style.removeProperty(key);
      }
    };
  }, [cssVariables]);

  const value = useMemo<IdpAuthContextValue>(
    () => ({
      client,
      clientId: effectiveClientId,
      session,
      user: session?.user ?? null,
      sessionLoaded,
      branding,
      brandingLoaded,
      loginMethods,
      loginMethodsLoaded,
      appearance,
      error,
      refreshSession,
      refreshBranding,
      refreshLoginMethods,
      signOut,
    }),
    [
      client,
      effectiveClientId,
      session,
      sessionLoaded,
      branding,
      brandingLoaded,
      loginMethods,
      loginMethodsLoaded,
      appearance,
      error,
      refreshSession,
      refreshBranding,
      refreshLoginMethods,
      signOut,
    ],
  );

  return (
    <IdpAuthContext.Provider value={value}>
      <div
        data-idp-provider=""
        className={appearance?.className}
        style={cssVariables as CSSProperties}
      >
        {children}
      </div>
    </IdpAuthContext.Provider>
  );
}

/**
 * 获取完整认证上下文（含 @idp/js 客户端、会话、品牌与登录方式）。
 */
export function useIdpAuth(): IdpAuthContextValue {
  const ctx = useContext(IdpAuthContext);
  if (!ctx) {
    throw new Error("useIdpAuth() 必须在 <IdpAuthProvider> 内部使用");
  }
  return ctx;
}

/**
 * 读取当前登录会话与状态。
 */
export function useSession(): UseSessionResult {
  const ctx = useIdpAuth();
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
  const ctx = useIdpAuth();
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
