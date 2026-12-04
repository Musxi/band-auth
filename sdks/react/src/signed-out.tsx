/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import type { JSX } from "react";
import { useSession } from "./auth-context.js";
import type { SignedOutProps } from "./types.js";

/**
 * 仅在会话已确认且用户未登录时渲染子内容。
 */
export function SignedOut({ children, fallback = null }: SignedOutProps): JSX.Element {
  const { loaded, isAuthenticated } = useSession();
  if (!loaded || isAuthenticated) {
    return <>{fallback}</>;
  }
  return <>{children}</>;
}
