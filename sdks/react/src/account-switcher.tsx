/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useCallback, useEffect, useState, type JSX } from "react";
import type { SessionPayload } from "@band-auth/js";
import { Button } from "@idp/ui/atoms";
import { useBandAuth, useSession } from "./auth-context.js";
import { cn, resolveSlotClassName } from "./class-names.js";
import { broadcastAuthLifecycleEvent } from "./lifecycle-channel.js";
import { navigateSafely, sanitizeNavigationUrl } from "./safe-url.js";
import { compactOutlineButtonStyle } from "./styles.js";
import type { AccountSwitcherProps } from "./types.js";

/**
 * 多账号切换器（基于 multiSession）：支持查看已登录设备会话、一键切换激活账号或添加其他账号。
 */
export function AccountSwitcher({
  onAccountSwitch,
  onAddAccount,
  addAccountUrl,
  className,
  classNames,
}: AccountSwitcherProps): JSX.Element | null {
  const { client, refreshSession, localization, navigate, classNames: providerClassNames } =
    useBandAuth();
  const { isAuthenticated, user } = useSession();
  const [sessions, setSessions] = useState<SessionPayload[]>([]);
  const [busyToken, setBusyToken] = useState<string | null>(null);

  const loadDeviceSessions = useCallback(async () => {
    try {
      const list = await client.listDeviceSessions();
      setSessions(Array.isArray(list) ? list : []);
    } catch {
      setSessions([]);
    }
  }, [client]);

  useEffect(() => {
    if (isAuthenticated && typeof window !== "undefined") {
      void loadDeviceSessions();
    }
  }, [isAuthenticated, loadDeviceSessions]);

  if (!isAuthenticated) return null;

  const slot = (nameKey: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(nameKey, base, providerClassNames, classNames);

  async function handleSwitch(item: SessionPayload) {
    const token = item.session?.token;
    if (!token || busyToken) return;
    setBusyToken(token);
    try {
      const next = await client.setActiveSession({ sessionToken: token });
      await refreshSession();
      broadcastAuthLifecycleEvent({
        type: "AUTH_ACCOUNT_SWITCHED",
        reason: "session_refreshed",
        sub: next?.user?.id ?? item.user?.id,
      });
      await onAccountSwitch?.(next);
    } finally {
      setBusyToken(null);
    }
  }

  const safeAddAccountUrl = sanitizeNavigationUrl(addAccountUrl, {
    allowedOrigins: [client.baseUrl],
  });

  function handleAddAccount() {
    if (onAddAccount) {
      onAddAccount();
      return;
    }
    if (safeAddAccountUrl) {
      navigateSafely(safeAddAccountUrl, navigate, { allowedOrigins: [client.baseUrl] });
    }
  }

  const otherSessions = sessions.filter((item) => item.user?.id !== user?.id);

  return (
    <div
      data-band-auth-account-switcher=""
      className={cn("ba:grid ba:gap-1", className)}
      style={{ display: "grid", gap: "0.25rem" }}
    >
      {otherSessions.map((item) => {
        const token = item.session?.token ?? item.session?.id;
        return (
          <button
            key={item.session?.id ?? item.user?.id}
            type="button"
            disabled={busyToken === token || !item.session?.token}
            onClick={() => void handleSwitch(item)}
            className={slot("row")}
            style={{
              width: "100%",
              textAlign: "left",
              padding: "0.375rem 0.5rem",
              fontSize: "0.75rem",
              border: "none",
              borderRadius: "var(--radius-md, 6px)",
              backgroundColor: "transparent",
              color: "inherit",
              cursor: "pointer",
            }}
          >
            {localization.userButton.switchAccount}: {item.user?.name || item.user?.email}
          </button>
        );
      })}
      {(onAddAccount || safeAddAccountUrl) && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleAddAccount}
          className={cn(slot("outlineButton"), slot("button"))}
          style={{ ...compactOutlineButtonStyle, width: "100%" }}
        >
          {localization.userButton.addAccount}
        </Button>
      )}
    </div>
  );
}
