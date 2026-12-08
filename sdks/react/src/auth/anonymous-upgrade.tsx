/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useState, type JSX } from "react";
import type { AuthSessionResult } from "@band-auth/js";
import { Button } from "@idp/ui/atoms";
import { UserCheck } from "lucide-react";
import { useBandAuth, useCapabilities, useSession } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { navigateSafely, sanitizeNavigationUrl } from "../safe-url.js";
import { alertInfoStyle, compactOutlineButtonStyle, outlineButtonStyle } from "../styles.js";

export interface AnonymousSignInButtonProps {
  disabled?: boolean;
  onSuccess?: (result: AuthSessionResult) => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 免注册匿名试用登录按钮（仅当池启用 anonymous 能力时渲染）。
 */
export function AnonymousSignInButton({
  disabled,
  onSuccess,
  onError,
  className,
  classNames,
}: AnonymousSignInButtonProps): JSX.Element | null {
  const { client, refreshSession, localization, classNames: providerClassNames } = useBandAuth();
  const capabilities = useCapabilities();
  const [busy, setBusy] = useState(false);

  if (!capabilities.anonymous) return null;

  async function handleAnonymous() {
    if (busy || disabled) return;
    setBusy(true);
    try {
      const res = await client.signInAnonymous();
      await refreshSession();
      await onSuccess?.(res);
    } catch (err) {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      disabled={busy || disabled}
      onClick={() => void handleAnonymous()}
      data-band-auth-anonymous=""
      className={cn(
        "ba:w-full ba:gap-2",
        resolveSlotClassName("outlineButton", className, providerClassNames, classNames),
        resolveSlotClassName("button", undefined, providerClassNames, classNames),
      )}
      style={outlineButtonStyle}
    >
      <UserCheck className="ba:size-4" aria-hidden="true" />
      <span>{busy ? localization.signIn.sending : localization.auth.anonymousButton}</span>
    </Button>
  );
}

export interface AnonymousUpgradeBannerProps {
  upgradeUrl?: string;
  onUpgradeClick?: () => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 匿名访客账号转正提示横幅（当当前用户 `isAnonymous` 为真时展示）。
 */
export function AnonymousUpgradeBanner({
  upgradeUrl,
  onUpgradeClick,
  className,
  classNames,
}: AnonymousUpgradeBannerProps): JSX.Element | null {
  const { user } = useSession();
  const { client, localization, navigate, classNames: providerClassNames } = useBandAuth();

  if (!user?.isAnonymous) return null;

  const safeUpgradeUrl = sanitizeNavigationUrl(upgradeUrl, {
    allowedOrigins: [client.baseUrl],
  });

  function handleUpgrade() {
    if (onUpgradeClick) {
      onUpgradeClick();
      return;
    }
    if (safeUpgradeUrl) {
      navigateSafely(safeUpgradeUrl, navigate, { allowedOrigins: [client.baseUrl] });
    }
  }

  return (
    <div
      role="status"
      data-band-auth-anonymous-upgrade=""
      className={cn(
        "ba:flex ba:items-center ba:justify-between ba:gap-3 ba:rounded-md ba:border ba:p-3",
        resolveSlotClassName("notice", className, providerClassNames, classNames),
      )}
      style={{
        ...alertInfoStyle,
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: "0.75rem",
      }}
    >
      <div>
        <div style={{ fontWeight: 600, fontSize: "0.875rem" }}>
          {localization.auth.anonymousUpgradeTitle}
        </div>
        <div style={{ fontSize: "0.75rem", color: "var(--muted-foreground, #5B677A)" }}>
          {localization.auth.anonymousUpgradeHint}
        </div>
      </div>
      {(onUpgradeClick || safeUpgradeUrl) && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleUpgrade}
          style={compactOutlineButtonStyle}
        >
          {localization.auth.anonymousUpgradeAction}
        </Button>
      )}
    </div>
  );
}
