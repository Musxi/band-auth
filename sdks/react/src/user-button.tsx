/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useState, type JSX } from "react";
import { AccountSwitcher } from "./account-switcher.js";
import { useBandAuth, useBranding, useSession } from "./auth-context.js";
import { resolveSlotClassName } from "./class-names.js";
import { collectTrustedSiteOrigins, navigateSafely, sanitizeNavigationUrl } from "./safe-url.js";
import type { UserButtonProps } from "./types.js";

function getInitials(name?: string | null, email?: string | null): string {
  const source = (name || email || "U").trim();
  return source.slice(0, 1).toUpperCase();
}

/**
 * 用户头像与快捷菜单按钮：支持展示当前用户、multiSession 多账号切换、跳转个人中心与退出登录。
 */
export function UserButton({
  onProfileClick,
  accountUrl,
  onSignOut,
  onSignInClick,
  signInUrl,
  onAddAccountClick,
  enableAccountSwitcher = true,
  showEmail = true,
  className,
  classNames,
}: UserButtonProps): JSX.Element {
  const { client, localization, navigate, classNames: providerClassNames } = useBandAuth();
  const { isAuthenticated, user, signOut } = useSession();
  const branding = useBranding();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const t = localization.userButton;

  const trustedOrigins = collectTrustedSiteOrigins({
    baseUrl: client.baseUrl,
    customLoginUrl: branding.data?.customLoginUrl,
    customAccountUrl: branding.data?.customAccountUrl,
    siteUrl: branding.data?.siteUrl,
  });
  const resolvedAccountUrl = accountUrl ?? branding.data?.customAccountUrl ?? undefined;
  const safeAccountUrl = sanitizeNavigationUrl(resolvedAccountUrl, {
    allowedOrigins: trustedOrigins,
  });
  const safeSignInUrl = sanitizeNavigationUrl(signInUrl ?? branding.data?.customLoginUrl, {
    allowedOrigins: trustedOrigins,
  });
  const buttonSlotClass = resolveSlotClassName("button", className, providerClassNames, classNames);

  if (!isAuthenticated || !user) {
    if (safeSignInUrl) {
      return (
        <a
          data-idp-user-button=""
          data-authenticated="false"
          href={safeSignInUrl}
          className={buttonSlotClass}
          style={{
            display: "inline-flex",
            alignItems: "center",
            padding: "0.4rem 0.85rem",
            fontSize: "0.875rem",
            fontWeight: 500,
            borderRadius: "var(--radius-md, 6px)",
            backgroundColor: "var(--primary, #0F766E)",
            color: "var(--primary-foreground, #FFFFFF)",
            textDecoration: "none",
          }}
        >
          {t.signIn}
        </a>
      );
    }
    return (
      <button
        type="button"
        data-idp-user-button=""
        data-authenticated="false"
        className={buttonSlotClass}
        onClick={onSignInClick}
        style={{
          display: "inline-flex",
          alignItems: "center",
          padding: "0.4rem 0.85rem",
          fontSize: "0.875rem",
          fontWeight: 500,
          border: "none",
          borderRadius: "var(--radius-md, 6px)",
          backgroundColor: "var(--primary, #0F766E)",
          color: "var(--primary-foreground, #FFFFFF)",
          cursor: "pointer",
        }}
      >
        {t.signIn}
      </button>
    );
  }

  async function handleSignOut() {
    if (busy) return;
    setBusy(true);
    try {
      await signOut();
      setOpen(false);
      await onSignOut?.();
    } finally {
      setBusy(false);
    }
  }

  function handleProfileAction() {
    setOpen(false);
    if (onProfileClick) {
      onProfileClick();
      return;
    }
    if (safeAccountUrl) {
      navigateSafely(safeAccountUrl, navigate, { allowedOrigins: trustedOrigins });
    }
  }

  return (
    <div
      data-idp-user-button=""
      data-authenticated="true"
      className={className}
      style={{ position: "relative", display: "inline-block" }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        className={resolveSlotClassName("button", undefined, providerClassNames, classNames)}
        onClick={() => setOpen((prev) => !prev)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "0.5rem",
          padding: "0.25rem 0.6rem 0.25rem 0.25rem",
          borderRadius: "9999px",
          border: "1px solid var(--border, #E2E7F0)",
          backgroundColor: "var(--card, #FFFFFF)",
          color: "var(--foreground, #0F172A)",
          cursor: "pointer",
        }}
      >
        {user.image ? (
          <img
            src={user.image}
            alt={user.name || "Avatar"}
            className={resolveSlotClassName("avatar", undefined, providerClassNames, classNames)}
            style={{ width: "1.75rem", height: "1.75rem", borderRadius: "9999px", objectFit: "cover" }}
          />
        ) : (
          <span
            aria-hidden="true"
            className={resolveSlotClassName("avatar", undefined, providerClassNames, classNames)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: "1.75rem",
              height: "1.75rem",
              borderRadius: "9999px",
              fontSize: "0.75rem",
              fontWeight: 600,
              backgroundColor: "var(--primary, #0F766E)",
              color: "var(--primary-foreground, #FFFFFF)",
            }}
          >
            {getInitials(user.name, user.email)}
          </span>
        )}
        <span style={{ fontSize: "0.8125rem", fontWeight: 500 }}>{user.name || user.email}</span>
      </button>

      {open && (
        <div
          role="menu"
          className={resolveSlotClassName("card", undefined, providerClassNames, classNames)}
          style={{
            position: "absolute",
            right: 0,
            marginTop: "0.375rem",
            minWidth: "14rem",
            borderRadius: "var(--radius-lg, 8px)",
            border: "1px solid var(--border, #E2E7F0)",
            backgroundColor: "var(--card, #FFFFFF)",
            color: "var(--foreground, #0F172A)",
            boxShadow: "0 10px 25px -5px rgba(15, 23, 42, 0.12)",
            padding: "0.5rem",
            zIndex: 50,
          }}
        >
          <div
            className={resolveSlotClassName("header", undefined, providerClassNames, classNames)}
            style={{
              padding: "0.375rem 0.5rem 0.5rem",
              borderBottom: "1px solid var(--border, #E2E7F0)",
              marginBottom: "0.375rem",
            }}
          >
            <div style={{ fontSize: "0.875rem", fontWeight: 600 }}>{user.name}</div>
            {showEmail && user.email && (
              <div style={{ fontSize: "0.75rem", color: "var(--muted-foreground, #5B677A)" }}>{user.email}</div>
            )}
          </div>

          {enableAccountSwitcher && (
            <div style={{ marginBottom: "0.375rem" }}>
              <AccountSwitcher
                onAccountSwitch={() => setOpen(false)}
                onAddAccount={onAddAccountClick}
                addAccountUrl={safeSignInUrl ?? undefined}
                classNames={classNames}
              />
            </div>
          )}

          {(onProfileClick || safeAccountUrl) && (
            <button
              type="button"
              role="menuitem"
              onClick={handleProfileAction}
              style={{
                width: "100%",
                textAlign: "left",
                padding: "0.45rem 0.5rem",
                fontSize: "0.8125rem",
                border: "none",
                borderRadius: "var(--radius-md, 6px)",
                backgroundColor: "transparent",
                color: "inherit",
                cursor: "pointer",
              }}
            >
              {t.profile}
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => void handleSignOut()}
            style={{
              width: "100%",
              textAlign: "left",
              padding: "0.45rem 0.5rem",
              fontSize: "0.8125rem",
              border: "none",
              borderRadius: "var(--radius-md, 6px)",
              backgroundColor: "transparent",
              color: "var(--status-danger, #BE123C)",
              cursor: "pointer",
            }}
          >
            {busy ? t.signingOut : t.signOut}
          </button>
        </div>
      )}
    </div>
  );
}
