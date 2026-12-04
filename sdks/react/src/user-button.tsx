import { useState } from "react";
import { useBranding, useSession } from "./auth-context.js";
import type { UserButtonProps } from "./types.js";

function getInitials(name?: string | null, email?: string | null): string {
  const source = (name || email || "U").trim();
  return source.slice(0, 1).toUpperCase();
}

/**
 * 用户头像与快捷菜单按钮：支持展示当前用户、跳转个人中心与退出登录。
 */
export function UserButton({
  onProfileClick,
  accountUrl,
  onSignOut,
  onSignInClick,
  signInUrl,
  showEmail = true,
  className,
}: UserButtonProps) {
  const { isAuthenticated, user, signOut } = useSession();
  const branding = useBranding();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const resolvedAccountUrl = accountUrl ?? branding.data?.customAccountUrl ?? undefined;

  if (!isAuthenticated || !user) {
    if (signInUrl) {
      return (
        <a
          data-idp-user-button=""
          data-authenticated="false"
          href={signInUrl}
          className={className}
          style={{
            display: "inline-flex",
            alignItems: "center",
            padding: "0.4rem 0.85rem",
            fontSize: "0.875rem",
            fontWeight: 500,
            borderRadius: "var(--idp-radius, 0.5rem)",
            backgroundColor: "var(--idp-primary, #18181b)",
            color: "var(--idp-primary-foreground, #fafafa)",
            textDecoration: "none",
          }}
        >
          登录
        </a>
      );
    }
    return (
      <button
        type="button"
        data-idp-user-button=""
        data-authenticated="false"
        className={className}
        onClick={onSignInClick}
        style={{
          display: "inline-flex",
          alignItems: "center",
          padding: "0.4rem 0.85rem",
          fontSize: "0.875rem",
          fontWeight: 500,
          border: "none",
          borderRadius: "var(--idp-radius, 0.5rem)",
          backgroundColor: "var(--idp-primary, #18181b)",
          color: "var(--idp-primary-foreground, #fafafa)",
          cursor: "pointer",
        }}
      >
        登录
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
    if (resolvedAccountUrl && typeof window !== "undefined") {
      window.location.assign(resolvedAccountUrl);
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
        onClick={() => setOpen((prev) => !prev)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "0.5rem",
          padding: "0.25rem 0.6rem 0.25rem 0.25rem",
          borderRadius: "9999px",
          border: "1px solid var(--idp-border, #e2e8f0)",
          backgroundColor: "var(--idp-bg, #ffffff)",
          color: "var(--idp-fg, #0f172a)",
          cursor: "pointer",
        }}
      >
        {user.image ? (
          <img
            src={user.image}
            alt={user.name || "Avatar"}
            style={{ width: "1.75rem", height: "1.75rem", borderRadius: "9999px", objectFit: "cover" }}
          />
        ) : (
          <span
            aria-hidden="true"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: "1.75rem",
              height: "1.75rem",
              borderRadius: "9999px",
              fontSize: "0.75rem",
              fontWeight: 600,
              backgroundColor: "var(--idp-primary, #18181b)",
              color: "var(--idp-primary-foreground, #fafafa)",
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
          style={{
            position: "absolute",
            right: 0,
            marginTop: "0.375rem",
            minWidth: "13rem",
            borderRadius: "var(--idp-radius, 0.5rem)",
            border: "1px solid var(--idp-border, #e2e8f0)",
            backgroundColor: "var(--idp-bg, #ffffff)",
            color: "var(--idp-fg, #0f172a)",
            boxShadow: "0 10px 25px -5px rgba(15, 23, 42, 0.12)",
            padding: "0.5rem",
            zIndex: 50,
          }}
        >
          <div
            style={{
              padding: "0.375rem 0.5rem 0.5rem",
              borderBottom: "1px solid var(--idp-border, #e2e8f0)",
              marginBottom: "0.375rem",
            }}
          >
            <div style={{ fontSize: "0.875rem", fontWeight: 600 }}>{user.name}</div>
            {showEmail && user.email && (
              <div style={{ fontSize: "0.75rem", color: "var(--idp-muted)" }}>{user.email}</div>
            )}
          </div>

          {(onProfileClick || resolvedAccountUrl) && (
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
                borderRadius: "calc(var(--idp-radius, 0.5rem) - 2px)",
                backgroundColor: "transparent",
                color: "inherit",
                cursor: "pointer",
              }}
            >
              个人中心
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
              borderRadius: "calc(var(--idp-radius, 0.5rem) - 2px)",
              backgroundColor: "transparent",
              color: "#b91c1c",
              cursor: "pointer",
            }}
          >
            {busy ? "正在退出…" : "退出登录"}
          </button>
        </div>
      )}
    </div>
  );
}
