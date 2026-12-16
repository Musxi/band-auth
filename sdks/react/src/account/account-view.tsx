/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useCallback, useEffect, useMemo, useState, type JSX } from "react";
import type {
  AccountAuthorizedSite,
  AccountProfileResponse,
  SessionRecord,
  UserPasskeyItem,
} from "@band-auth/js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@idp/ui/atoms";
import { useBandAuth, useCapabilities, useSession } from "../auth-context.js";
import { AnonymousUpgradeBanner } from "../auth/anonymous-upgrade.js";
import { cn, resolveSlotClassName } from "../class-names.js";
import { cardStyle } from "../styles.js";
import type { AccountViewCard, AccountViewProps, AccountViewTab } from "../types.js";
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
 * 完整账户中心页面组件：支持内嵌卡片（card）与全屏双栏工作区（workspace）两种布局，
 * 并按池生效 `capabilities` 动态显隐模块。
 */
export function AccountView({
  view: controlledView,
  defaultView = "profile",
  onViewChange,
  layout = "card",
  hideNav = false,
  hiddenCards,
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
  const isWorkspaceNoNav = layout === "workspace" && hideNav;
  const hiddenCardSet = useMemo(() => new Set<AccountViewCard>(hiddenCards ?? []), [hiddenCards]);
  const isHidden = useCallback((card: AccountViewCard) => hiddenCardSet.has(card), [hiddenCardSet]);
  const hidePasskeys = hiddenCardSet.has("passkeys");

  const navItems = useMemo(() => {
    const list: Array<{ id: AccountViewTab; label: string }> = [
      { id: "profile", label: localization.account.navProfile },
      { id: "security", label: localization.account.navSecurity },
      { id: "sessions", label: localization.account.navSessions },
    ];
    if (capabilities.apiKey && !hiddenCardSet.has("apiKeys")) {
      list.push({ id: "api-keys", label: localization.account.navApiKeys });
    }
    if (!hiddenCardSet.has("deleteAccount")) {
      list.push({ id: "danger", label: localization.account.navDanger });
    }
    return list;
  }, [localization.account, capabilities.apiKey, hiddenCardSet]);

  const reloadAccountData = useCallback(async () => {
    try {
      const [profileRes, sessionList, passkeyList] = await Promise.all([
        client.getAccountProfile().catch(() => null),
        client.listSessions().catch(() => []),
        capabilities.passkey && !hidePasskeys
          ? client.listPasskeys().catch(() => [])
          : Promise.resolve([]),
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
  }, [client, capabilities.passkey, hidePasskeys, onError]);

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
        data-layout={layout}
        className={slot("card", className)}
        style={{ ...cardStyle, maxWidth: "42rem" }}
      >
        <CardContent className={slot("content")}>
          <p
            className={slot("description")}
            style={{
              margin: 0,
              fontSize: "0.875rem",
              color: "var(--muted-foreground, #5B677A)",
            }}
          >
            {localization.userProfile.unauthenticatedHint}
          </p>
        </CardContent>
      </Card>
    );
  }

  function renderViewPanels(useWorkspaceGrid: boolean) {
    if (useWorkspaceGrid) {
      return (
        <div
          className={cn("ba:grid ba:grid-cols-1 ba:xl:grid-cols-2 ba:gap-4 ba:items-start", slot("content"))}
          style={{ alignItems: "start" }}
        >
          {activeView === "profile" && (
            <>
              {(!isHidden("avatar") || !isHidden("profile")) && (
                <div className="ba:grid ba:gap-4" style={{ display: "grid", gap: "1rem" }}>
                  {!isHidden("avatar") && <AvatarCard classNames={classNames} />}
                  {!isHidden("profile") && (
                    <ProfileCard onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
                  )}
                </div>
              )}
              {(!isHidden("email") || !isHidden("phone")) && (
                <div className="ba:grid ba:gap-4" style={{ display: "grid", gap: "1rem" }}>
                  {!isHidden("email") && (
                    <EmailCard profile={profile} onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
                  )}
                  {!isHidden("phone") && (
                    <PhoneCard onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
                  )}
                </div>
              )}
            </>
          )}
          {activeView === "security" && (
            <>
              {(!isHidden("password") || !isHidden("connectedAccounts")) && (
                <div className="ba:grid ba:gap-4" style={{ display: "grid", gap: "1rem" }}>
                  {!isHidden("password") && (
                    <PasswordCard onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
                  )}
                  {!isHidden("connectedAccounts") && (
                    <ConnectedAccountsCard
                      methods={profile?.methods ?? []}
                      onUpdate={handleReloadAll}
                      onError={onError}
                      classNames={classNames}
                    />
                  )}
                </div>
              )}
              {(!isHidden("twoFactor") || !isHidden("passkeys")) && (
                <div className="ba:grid ba:gap-4" style={{ display: "grid", gap: "1rem" }}>
                  {!isHidden("twoFactor") && (
                    <TwoFactorCard onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
                  )}
                  {!isHidden("passkeys") && (
                    <PasskeysCard passkeys={passkeys} onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
                  )}
                </div>
              )}
            </>
          )}
          {activeView === "sessions" && (
            <>
              {!isHidden("sessions") && (
                <SessionsCard sessions={sessions} onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
              )}
              {!isHidden("authorizedApps") && (
                <AuthorizedAppsCard
                  sites={authorizedSites}
                  onUpdate={handleReloadAll}
                  onError={onError}
                  classNames={classNames}
                />
              )}
            </>
          )}
          {activeView === "api-keys" && !isHidden("apiKeys") && (
            <div className="ba:xl:col-span-2">
              <ApiKeysCard onError={onError} classNames={classNames} />
            </div>
          )}
          {activeView === "danger" && !isHidden("deleteAccount") && (
            <div className="ba:xl:col-span-2">
              <DeleteAccountCard
                deletionRequest={profile?.deletionRequest ?? null}
                onUpdate={handleReloadAll}
                onError={onError}
                classNames={classNames}
              />
            </div>
          )}
        </div>
      );
    }

    return (
      <div className={cn("ba:grid ba:gap-4", slot("content"))} style={{ display: "grid", gap: "1rem" }}>
        {activeView === "profile" && (
          <>
            {!isHidden("avatar") && <AvatarCard classNames={classNames} />}
            {!isHidden("profile") && (
              <ProfileCard onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
            )}
            {!isHidden("email") && (
              <EmailCard profile={profile} onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
            )}
            {!isHidden("phone") && (
              <PhoneCard onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
            )}
          </>
        )}
        {activeView === "security" && (
          <>
            {!isHidden("password") && (
              <PasswordCard onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
            )}
            {!isHidden("connectedAccounts") && (
              <ConnectedAccountsCard
                methods={profile?.methods ?? []}
                onUpdate={handleReloadAll}
                onError={onError}
                classNames={classNames}
              />
            )}
            {!isHidden("twoFactor") && (
              <TwoFactorCard onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
            )}
            {!isHidden("passkeys") && (
              <PasskeysCard passkeys={passkeys} onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
            )}
          </>
        )}
        {activeView === "sessions" && (
          <>
            {!isHidden("sessions") && (
              <SessionsCard sessions={sessions} onUpdate={handleReloadAll} onError={onError} classNames={classNames} />
            )}
            {!isHidden("authorizedApps") && (
              <AuthorizedAppsCard
                sites={authorizedSites}
                onUpdate={handleReloadAll}
                onError={onError}
                classNames={classNames}
              />
            )}
          </>
        )}
        {activeView === "api-keys" && !isHidden("apiKeys") && (
          <ApiKeysCard onError={onError} classNames={classNames} />
        )}
        {activeView === "danger" && !isHidden("deleteAccount") && (
          <DeleteAccountCard
            deletionRequest={profile?.deletionRequest ?? null}
            onUpdate={handleReloadAll}
            onError={onError}
            classNames={classNames}
          />
        )}
      </div>
    );
  }

  if (isWorkspaceNoNav) {
    return (
      <section
        data-band-auth-account-view=""
        data-idp-user-profile=""
        data-authenticated={isAuthenticated ? "true" : "pending"}
        data-layout="workspace"
        className={cn("ba:grid ba:gap-4 ba:w-full", className)}
        style={{ width: "100%", display: "grid", gap: "1rem" }}
      >
        <AnonymousUpgradeBanner upgradeUrl={upgradeUrl} onUpgradeClick={onUpgradeClick} classNames={classNames} />
        {renderViewPanels(true)}
      </section>
    );
  }

  return (
    <section
      data-band-auth-account-view=""
      data-idp-user-profile=""
      data-authenticated={isAuthenticated ? "true" : "pending"}
      data-layout={layout}
      className={cn("ba:grid ba:gap-6 ba:w-full", slot("card", className))}
      style={{ ...cardStyle, maxWidth: "100%", width: "100%", display: "grid", gap: "1rem" }}
    >
      <CardHeader className={slot("header")} style={{ padding: 0 }}>
        <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "1.125rem", fontWeight: 600 }}>
          {localization.userProfile.title}
        </CardTitle>
        {user?.email && (
          <CardDescription
            className={slot("description")}
            style={{
              margin: "0.25rem 0 0",
              fontSize: "0.8125rem",
              color: "var(--muted-foreground, #5B677A)",
            }}
          >
            {user.email}
          </CardDescription>
        )}
      </CardHeader>

      <AnonymousUpgradeBanner upgradeUrl={upgradeUrl} onUpgradeClick={onUpgradeClick} classNames={classNames} />

      <div
        className="ba:grid ba:gap-4 ba:md:grid-cols-[12.5rem_minmax(0,1fr)]"
        style={{ display: "grid", gap: "1rem" }}
      >
        {!hideNav && (
          <nav
            aria-label={localization.userProfile.title}
            className={cn("ba:flex ba:flex-row ba:md:flex-col ba:gap-1 ba:flex-wrap", slot("nav"))}
            style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem", alignContent: "start" }}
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
                    borderRadius: "var(--radius-md, 6px)",
                    border: active
                      ? "1px solid var(--border, #E2E7F0)"
                      : "1px solid transparent",
                    borderLeft: active
                      ? "2.5px solid var(--primary, #0F766E)"
                      : "2.5px solid transparent",
                    backgroundColor: active ? "var(--surface-header, #F8FAFC)" : "transparent",
                    color: active
                      ? "var(--foreground, #0F172A)"
                      : "var(--muted-foreground, #5B677A)",
                    cursor: "pointer",
                  }}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        )}

        {renderViewPanels(layout === "workspace")}
      </div>
    </section>
  );
}
