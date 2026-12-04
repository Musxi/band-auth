/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import type { JSX } from "react";
import { useSession } from "./auth-context.js";
import type { SignedInProps } from "./types.js";

/**
 * 仅在当前用户已登录时渲染子内容。
 */
export function SignedIn({ children, fallback = null }: SignedInProps): JSX.Element {
  const { loaded, isAuthenticated } = useSession();
  if (!loaded || !isAuthenticated) {
    return <>{fallback}</>;
  }
  return <>{children}</>;
}
