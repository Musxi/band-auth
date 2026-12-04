/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useEffect, type JSX } from "react";
import { useBandAuth, useBranding, useSession } from "./auth-context.js";
import { navigateSafely } from "./safe-url.js";
import type { RedirectToSignInProps } from "./types.js";

/**
 * 守卫组件：当会话已加载且未登录时自动跳转至登录页（优先使用 Provider `navigate`）。
 */
export function RedirectToSignIn({
  signInUrl,
  redirectTo,
  children = null,
}: RedirectToSignInProps): JSX.Element {
  const { client, navigate } = useBandAuth();
  const { loaded, isAuthenticated } = useSession();
  const branding = useBranding();

  useEffect(() => {
    if (!loaded || isAuthenticated || typeof window === "undefined") return;
    const baseSignIn = signInUrl || branding.data?.customLoginUrl || "/login";
    const returnTarget = redirectTo || window.location.href;
    const sep = baseSignIn.includes("?") ? "&" : "?";
    const targetUrl = `${baseSignIn}${sep}return_to=${encodeURIComponent(returnTarget)}`;
    navigateSafely(targetUrl, navigate, { allowedOrigins: [client.baseUrl] });
  }, [
    loaded,
    isAuthenticated,
    signInUrl,
    redirectTo,
    branding.data?.customLoginUrl,
    client.baseUrl,
    navigate,
  ]);

  return <>{children}</>;
}
