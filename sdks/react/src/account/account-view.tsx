/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useCallback, useEffect, useMemo, useState, type JSX } from "react";
import type {
  AccountAuthorizedSite,
  AccountProfileResponse,
  SessionRecord,
  UserPasskeyItem,
} from "@band-auth/js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@idp/ui";
import { useBandAuth, useCapabilities, useSession } from "../auth-context.js";
import { AnonymousUpgradeBanner } from "../auth/anonymous-upgrade.js";
import { cn, resolveSlotClassName } from "../class-names.js";
import { cardStyle } from "../styles.js";
import type { AccountViewProps, AccountViewTab } from "../types.js";
import { ApiKeysCard } from "./api-keys-card.js";
import { AuthorizedAppsCard } from "./authorized-apps-card.js";
import { AvatarCard } from "./avatar-card.js";
import { ConnectedAccountsCard } from "./connected-accounts-card.js";
import { DeleteAccountCard } from "./delete-account-card.js";
import { EmailCard } from "./email-card.js";
import { PasskeysCard } from "./passkeys-card.js";
import { PasswordCard } from "./password-card.js";
import { PhoneCard } from "./phone-card.js";
import { ProfileCard } from "./profile-card.js";
import { SessionsCard } from "./sessions-card.js";
import { TwoFactorCard } from "./two-factor-card.js";

/**
 * 完整账户中心页面组件：左侧导航 + 右侧卡片组合，按池生效 `capabilities` 动态显隐模块。
 */
export function AccountView({
  view: controlledView,
  defaultView = "profile",
  onViewChange,
  upgradeUrl,
  onUpgradeClick,
  onUpdate,
  onError,
  className,
  classNames,
}: AccountViewProps): JSX.Element {
  const { client, refreshSession, localization, classNames: providerClassNames } = useBandAuth();
  const { loaded, isAuthenticated, user } = useSession();
  const capabilities = useCapabilities();

  const [internalView, setInternalView] = useState<AccountViewTab>(controlledView ?? defaultView);
  const [profile, setProfile] = useState<AccountProfileResponse | null>(null);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [passkeys, setPasskeys] = useState<UserPasskeyItem[]>([]);
  const [authorizedSites, setAuthorizedSites] = useState<AccountAuthorizedSite[]>([]);

  const activeView = controlledView ?? internalView;

  const navItems = useMemo(() => {
    const list: Array<{ id: AccountViewTab; label: string }> = [
      { id: "profile", label: localization.account.navProfile },
      { id: "security", label: localization.account.navSecurity },
      { id: "sessions", label: localization.account.navSessions },
    ];
    if (capabilities.apiKey) {
      list.push({ id: "api-keys", label: localization.account.navApiKeys });
    }
    list.push({ id: "danger", label: localization.account.navDanger });
    return list;
  }, [localization.account, capabilities.apiKey]);

  const reloadAccountData = useCallback(async () => {
    try {
      const [profileRes, sessionList, passkeyList] = await Promise.all([
        client.getAccountProfile().catch(() => null),
        client.listSessions().catch(() => []),
        capabilities.passkey ? client.listPasskeys().catch(() => []) : Promise.resolve([]),
      ]);
      setProfile(profileRes);
      setSessions(sessionList);
      setPasskeys(passkeyList);
      if (profileRes?.authorizedSites) {
        setAuthorizedSites(profileRes.authorizedSites);
      } else {
        const sites = await client.listAuthorizedSites().catch(() => []);
        setAuthorizedSites(sites);
      }
    } catch (err) {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  }, [client, capabilities.passkey, onError]);

  useEffect(() => {
    if (isAuthenticated && typeof window !== "undefined") {
      void reloadAccountData();
    }
  }, [isAuthenticated, reloadAccountData]);

  async function handleReloadAll() {
    await Promise.all([refreshSession(), reloadAccountData()]);
    await onUpdate?.();
  }

  function handleSelectTab(next: AccountViewTab) {
    if (!controlledView) setInternalView(next);
    onViewChange?.(next);
  }

  const slot = (nameKey: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(nameKey, base, providerClassNames, classNames);

  if (loaded && !isAuthenticated) {
    return (
      <Card
        data-band-auth-account-view=""
        data-idp-user-profile=""
        data-authenticated="false"
        className={slot("card", className)}
        style={{ ...cardStyle, maxWidth: "42rem" }}
      >
        <CardContent className={slot("content")}>
          <p className={slot("description")} style={{ margin: 0, fontSize: "0.875rem", color: "var(--idp-muted)" }}>
            {localization.userProfile.unauthenticatedHint}
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <section
      data-band-auth-account-view=""
      data-idp-user-profile=""
      data-authenticated={isAuthenticated ? "true" : "pending"}
      className={cn("ba:grid ba:gap-6", slot("card", className))}
      style={{ ...cardStyle, maxWidth: "56rem", display: "grid", gap: "1rem" }}
    >
      <CardHeader className={slot("header")} style={{ padding: 0 }}>
        <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "1.125rem", fontWeight: 600 }}>
          {localization.userProfile.title}
        </CardTitle>
        {user?.email && (
          <CardDescription className={slot("description")} style={{ margin: "0.25rem 0 0", fontSize: "0.8125rem", color: "var(--idp-muted)" }}>
            {user.email}
          </CardDescription>
        )}
      </CardHeader>

      <AnonymousUpgradeBanner upgradeUrl={upgradeUrl} onUpgradeClick={onUpgradeClick} classNames={classNames} />

      <div
        className="ba:grid ba:gap-4 ba:md:grid-cols-[12rem_minmax(0,1fr)]"
        style={{ display: "grid", gap: "1rem" }}
      >
        <nav
          aria-label={localization.userProfile.title}
          className={cn("ba:flex ba:flex-row ba:md:flex-col ba:gap-1 ba:flex-wrap", slot("nav"))}
          style={{ display: "flex", flexWrap: "wrap", gap: "0.375rem" }}
        >
          {navItems.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => handleSelectTab(item.id)}
                className={slot("navItem")}
                style={{
                  textAlign: "left",
                  padding: "0.45rem 0.75rem",
                  fontSize: "0.8125rem",
                  fontWeight: active ? 600 : 500,
                  borderRadius: "var(--idp-radius, 0.5rem)",
                  border: "1px solid var(--idp-border, #e2e8f0)",
                  backgroundColor: active ? "var(--idp-primary, #18181b)" : "transparent",
                  color: active ? "var(--idp-primary-foreground, #fafafa)" : "var(--idp-fg)",
                  cursor: "pointer",
                }}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className={cn("ba:grid ba:gap-4", slot("content"))} style={{ display: "grid", gap: "1rem" }}>
          {activeView === "profile" && (
            <>
              <AvatarCard classNames={classNames} />
              <ProfileCard onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
              <EmailCard profile={profile} onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
              <PhoneCard onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
            </>
          )}
          {activeView === "security" && (
            <>
              <PasswordCard onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
              <ConnectedAccountsCard
                methods={profile?.methods ?? []}
                onUpdate={handleReloadAll}
                onError={onError}
                classNames={classNames}
              />
              <TwoFactorCard onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
              <PasskeysCard passkeys={passkeys} onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
            </>
          )}
          {activeView === "sessions" && (
            <>
              <SessionsCard sessions={sessions} onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
              <AuthorizedAppsCard
                sites={authorizedSites}
                onUpdate={handleReloadAll}
                onError={onError}
                classNames={classNames}
              />
            </>
          )}
          {activeView === "api-keys" && <ApiKeysCard onError={onError} classNames={classNames} />}
          {activeView === "danger" && (
            <DeleteAccountCard
              deletionRequest={profile?.deletionRequest ?? null}
              onUpdate={handleReloadAll}
              onError={onError}
              classNames={classNames}
            />
          )}
        </div>
      </div>
    </section>
  );
}
