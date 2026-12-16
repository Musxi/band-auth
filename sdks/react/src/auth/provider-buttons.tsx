/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import { Badge, Button } from "@idp/ui/atoms";
import { useBandAuth, useCapabilities } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { formatMessage, resolveLocalizedError, resolveProviderLabel } from "../i18n.js";
import { navigateSafely } from "../safe-url.js";
import { alertErrorStyle, outlineButtonStyle } from "../styles.js";
import {
  buildPopupOAuthCallbackUrl,
  closeOAuthPopupSafely,
  navigateAndMonitorOAuthPopup,
  openOAuthPopupWindow,
} from "./oauth-popup.js";
import { renderProviderIcon } from "./provider-icons.js";

export interface ProviderButtonsProps {
  callbackURL?: string;
  oauthPopup?: boolean;
  bffBasePath?: string;
  disabled?: boolean;
  lastUsedProvider?: string | null;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

function resolveDefaultCallbackUrl(explicit?: string): string {
  if (explicit) return explicit;
  if (typeof window !== "undefined") return window.location.href;
  return "/";
}

/**
 * 第三方社交登录与微信扫码登录按钮集合，支持展示“上次使用”角标。
 */
export function ProviderButtons({
  callbackURL,
  oauthPopup = false,
  bffBasePath,
  disabled,
  lastUsedProvider,
  onError,
  className,
  classNames,
}: ProviderButtonsProps): JSX.Element | null {
  const {
    client,
    loginMethods,
    lastLoginMethod: contextLastLoginMethod,
    localization,
    classNames: providerClassNames,
  } = useBandAuth();
  const lastLoginMethod = lastUsedProvider !== undefined ? lastUsedProvider : contextLastLoginMethod;
  const capabilities = useCapabilities();
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [popupError, setPopupError] = useState("");
  const stopMonitorRef = useRef<(() => void) | null>(null);

  useEffect(() => () => stopMonitorRef.current?.(), []);

  const socialProviders = useMemo(
    () => (loginMethods?.socialProviders ?? []).filter((item) => item.enabled),
    [loginMethods],
  );
  const wechatEnabled = capabilities.wechatQr;

  const activeSocialProviders = capabilities.socialProviders ? socialProviders : [];
  const totalCount = (wechatEnabled ? 1 : 0) + activeSocialProviders.length;

  if (totalCount === 0) {
    return null;
  }

  const wechatLastUsed = Boolean(
    wechatEnabled && capabilities.lastLoginMethod && lastLoginMethod === "wechat",
  );
  const hasAnyLastUsedBadge =
    wechatLastUsed ||
    activeSocialProviders.some(
      (btn) =>
        Boolean(capabilities.lastLoginMethod) &&
        (lastLoginMethod === btn.id || lastLoginMethod === btn.methodKey),
    );
  const gridCols: 1 | 2 = totalCount >= 2 && !hasAnyLastUsedBadge ? 2 : 1;

  async function handleProviderClick(providerId: string) {
    if (busyProvider || disabled) return;
    setPopupError("");
    let popup: Window | null = null;
    if (oauthPopup) {
      try {
        popup = openOAuthPopupWindow(localization.auth.oauthPopupBlocked);
      } catch (err) {
        const e = err instanceof Error ? err : new Error(String(err));
        setPopupError(resolveLocalizedError(err, localization));
        onError?.(e);
        return;
      }
    }
    setBusyProvider(providerId);
    try {
      const targetCallback = oauthPopup
        ? buildPopupOAuthCallbackUrl({ callbackURL, bffBasePath })
        : resolveDefaultCallbackUrl(callbackURL);
      const url = await client.getSocialSignInUrl({
        provider: providerId,
        callbackURL: targetCallback,
      });
      if (oauthPopup && popup) {
        stopMonitorRef.current?.();
        stopMonitorRef.current = navigateAndMonitorOAuthPopup(popup, url, () => {
          setBusyProvider(null);
        });
        return;
      }
      if (typeof window !== "undefined") {
        if (!navigateSafely(url, undefined, { allowExternalHttp: true })) {
          throw new Error("Blocked unsafe OAuth redirect URL");
        }
      }
    } catch (err) {
      closeOAuthPopupSafely(popup);
      setBusyProvider(null);
      const e = err instanceof Error ? err : new Error(String(err));
      setPopupError(resolveLocalizedError(err, localization));
      onError?.(e);
    }
  }

  const slotButtonClass = cn(
    "ba-provider-btn ba:w-full ba:justify-center ba:gap-2",
    resolveSlotClassName("outlineButton", undefined, providerClassNames, classNames),
    resolveSlotClassName("button", undefined, providerClassNames, classNames),
  );
  const compactDualColButtonStyle = {
    ...outlineButtonStyle,
    padding: "0.25rem 0.625rem",
    fontSize: "0.8125rem",
    height: "auto",
    minHeight: "var(--band-control-height, 40px)",
    minWidth: 0,
  };
  const isTrailingOddFullWidth = (buttonIndex: number) =>
    gridCols === 2 && totalCount % 2 === 1 && buttonIndex === totalCount - 1;
  const resolveButtonStyle = (buttonIndex: number) =>
    gridCols === 2 && !isTrailingOddFullWidth(buttonIndex)
      ? compactDualColButtonStyle
      : outlineButtonStyle;

  return (
    <div
      data-band-auth-providers=""
      data-cols={String(gridCols)}
      className={cn("ba-providers-grid ba:grid ba:gap-2", className)}
      style={{ display: "grid", gap: "0.5rem" }}
    >
      {wechatEnabled && (
        <Button
          type="button"
          variant="outline"
          disabled={Boolean(busyProvider) || disabled}
          onClick={() => void handleProviderClick("wechat")}
          data-provider="wechat"
          className={slotButtonClass}
          style={resolveButtonStyle(0)}
        >
          {renderProviderIcon("wechat")}
          <span>{localization.signIn.wechatButton}</span>
          {wechatLastUsed && (
            <Badge
              variant="secondary"
              className={resolveSlotClassName("badge", "ba:ml-1 ba:text-[10px]", providerClassNames, classNames)}
            >
              {localization.signIn.lastUsedBadge}
            </Badge>
          )}
        </Button>
      )}
      {activeSocialProviders.map((btn, index) => {
        const buttonIndex = (wechatEnabled ? 1 : 0) + index;
        const isLastUsed =
          Boolean(capabilities.lastLoginMethod) &&
          (lastLoginMethod === btn.id || lastLoginMethod === btn.methodKey);
        return (
          <Button
            key={btn.id}
            type="button"
            variant="outline"
            disabled={Boolean(busyProvider) || disabled}
            onClick={() => void handleProviderClick(btn.id)}
            data-provider={btn.id}
            className={slotButtonClass}
            style={resolveButtonStyle(buttonIndex)}
          >
            {renderProviderIcon(btn.id)}
            <span>{formatMessage(localization.signIn.socialButton, { provider: resolveProviderLabel(localization, btn.id, btn.label) })}</span>
            {isLastUsed && (
              <Badge
                variant="secondary"
                className={resolveSlotClassName("badge", "ba:ml-1 ba:text-[10px]", providerClassNames, classNames)}
              >
                {localization.signIn.lastUsedBadge}
              </Badge>
            )}
          </Button>
        );
      })}
      {popupError && !onError && (
        <div role="alert" style={{ ...alertErrorStyle, gridColumn: "1 / -1" }}>
          {popupError}
        </div>
      )}
    </div>
  );
}
