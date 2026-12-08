/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FullOrganizationRecord, OrganizationRecord } from "@band-auth/js";
import { Button, Card, CardContent } from "@idp/ui/atoms";
import { MetadataRow, SectionHeader, SegmentedTabs, StatePanel, type SegmentedOption } from "@idp/ui/primitives";
import { Plus } from "lucide-react";
import { useBandAuth, useCapabilities, useSession } from "../auth-context.js";
import { resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { CreateOrganizationDialog } from "./create-organization-dialog.js";
import { InvitationsCard } from "./invitations-card.js";
import { MembersCard } from "./members-card.js";
import { getOrgText } from "./org-shared.js";
import { OrganizationApiKeysCard } from "./organization-api-keys-card.js";
import { OrganizationSettingsCard } from "./organization-settings-card.js";
import { OrganizationSwitcher } from "./organization-switcher.js";
import { RolesCard } from "./roles-card.js";
import { TeamsCard } from "./teams-card.js";

export type OrganizationViewTab =
  | "settings"
  | "members"
  | "invitations"
  | "teams"
  | "roles"
  | "api-keys";

export interface OrganizationViewProps {
  /** 指定组织 ID（省略时自动读取当前激活组织或列表首个组织） */
  organizationId?: string;
  /** 非受控默认标签 */
  defaultTab?: OrganizationViewTab;
  /** 受控当前标签 */
  tab?: OrganizationViewTab;
  onTabChange?: (tab: OrganizationViewTab) => void;
  hideSwitcher?: boolean;
  hideApiKeys?: boolean;
  hideSlug?: boolean;
  onCreateSuccess?: (organization: OrganizationRecord) => void | Promise<void>;
  onDeleteSuccess?: () => void | Promise<void>;
  onLeaveSuccess?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 组织整页管理视图组件：集成了组织切换器、新建组织弹窗与六大子视图
 * （设置、成员、邀请、团队、动态角色与组织 API Key）。
 */
export function OrganizationView({
  organizationId: orgIdProp,
  defaultTab = "settings",
  tab: tabProp,
  onTabChange,
  hideSwitcher = false,
  hideApiKeys = false,
  hideSlug = false,
  onCreateSuccess,
  onDeleteSuccess,
  onLeaveSuccess,
  onError,
  className,
  classNames,
}: OrganizationViewProps) {
  const {
    client,
    locale,
    localization,
    refreshSession,
    classNames: providerClassNames,
  } = useBandAuth();
  const { loaded: sessionLoaded, isAuthenticated, session } = useSession();
  const capabilities = useCapabilities();
  const t = getOrgText(locale, localization);

  const slot = (key: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(key, base, providerClassNames, classNames);

  const [internalTab, setInternalTab] = useState<OrganizationViewTab>(defaultTab);
  const activeTab = tabProp ?? internalTab;

  const [organizations, setOrganizations] = useState<OrganizationRecord[]>([]);
  const [fullOrg, setFullOrg] = useState<FullOrganizationRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);

  const setActiveTab = (next: OrganizationViewTab) => {
    if (tabProp === undefined) setInternalTab(next);
    onTabChange?.(next);
  };

  const loadOrganizationsAndActive = useCallback(async () => {
    if (!isAuthenticated) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const list = await client.organization.list();
      const orgList = Array.isArray(list) ? list : [];
      setOrganizations(orgList);

      const desiredId =
        orgIdProp ??
        session?.activeOrganizationId ??
        orgList[0]?.id;

      if (!desiredId) {
        setFullOrg(null);
        return;
      }

      if (!session?.activeOrganizationId && !orgIdProp && orgList[0]) {
        await client.organization.setActive({ organizationId: orgList[0].id }).catch(() => null);
        await refreshSession();
      }

      const full = await client.organization.getFull({ organizationId: desiredId });
      setFullOrg(full);
    } catch (err) {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setLoading(false);
    }
  }, [client, isAuthenticated, onError, orgIdProp, refreshSession, session?.activeOrganizationId]);

  useEffect(() => {
    if (sessionLoaded) {
      void loadOrganizationsAndActive();
    }
  }, [loadOrganizationsAndActive, sessionLoaded]);

  const showApiKeys = !hideApiKeys && capabilities.apiKey;

  const tabOptions = useMemo<Array<SegmentedOption<OrganizationViewTab>>>(() => {
    const items: Array<SegmentedOption<OrganizationViewTab>> = [
      { value: "settings", label: t.settings },
      { value: "members", label: t.members, count: fullOrg?.members?.length },
      { value: "invitations", label: t.invitations, count: fullOrg?.invitations?.length },
      { value: "teams", label: t.teams, count: fullOrg?.teams?.length },
      { value: "roles", label: t.roles },
    ];
    if (showApiKeys) {
      items.push({ value: "api-keys", label: t.apiKeys });
    }
    return items;
  }, [fullOrg?.invitations?.length, fullOrg?.members?.length, fullOrg?.teams?.length, showApiKeys, t]);

  if (sessionLoaded && !isAuthenticated) {
    return (
      <Card
        data-band-auth-organization-view=""
        data-authenticated="false"
        className={slot("card", `ba:mx-auto ba:w-full ba:max-w-3xl ba:rounded-xl ba:border ba:border-border ba:bg-card ba:p-6 ${className ?? ""}`)}
      >
        <CardContent className="ba:p-0">
          <StatePanel mode="empty" title={t.title} description={t.unauthenticatedHint} />
        </CardContent>
      </Card>
    );
  }

  return (
    <div
      data-band-auth-organization-view=""
      className={slot("root", `ba:mx-auto ba:flex ba:w-full ba:max-w-4xl ba:flex-col ba:gap-6 ${className ?? ""}`)}
    >
      <SectionHeader
        title={fullOrg?.name ?? t.title}
        description={
          fullOrg ? (
            undefined
          ) : (
            t.noOrgsDesc
          )
        }
        actions={
          <div className="ba:flex ba:flex-wrap ba:items-center ba:gap-2">
            {!hideSwitcher && (
              <OrganizationSwitcher
                organizations={organizations}
                activeOrganization={fullOrg}
                hideSlug={hideSlug}
                onSelectOrganization={async () => {
                  await loadOrganizationsAndActive();
                }}
                onCreateSuccess={async (created) => {
                  await loadOrganizationsAndActive();
                  await onCreateSuccess?.(created);
                }}
                onError={onError}
                classNames={classNames}
              />
            )}
            <Button
              type="button"
              size="sm"
              onClick={() => setCreateOpen(true)}
              className={slot("primaryButton", "ba:inline-flex ba:h-10 ba:items-center ba:gap-1.5 ba:rounded-lg ba:bg-primary ba:px-3.5 ba:text-xs ba:font-medium ba:text-primary-foreground ba:cursor-pointer")}
            >
              <Plus className="ba:size-3.5" aria-hidden="true" />
              <span>{t.createOrg}</span>
            </Button>
          </div>
        }
      />

      {fullOrg && (
        <MetadataRow
          items={[
            { label: t.orgSlug, value: fullOrg.slug, mono: true },
            { label: t.members, value: fullOrg.members?.length ?? 0, mono: true },
            { label: t.teams, value: fullOrg.teams?.length ?? 0, mono: true },
          ]}
        />
      )}

      {loading ? (
        <StatePanel mode="loading" skeletonRows={4} />
      ) : !fullOrg ? (
        <StatePanel
          mode="empty"
          title={t.noOrgs}
          description={t.noOrgsDesc}
          actionLabel={t.createOrg}
          onAction={() => setCreateOpen(true)}
        />
      ) : (
        <>
          <div className="ba:overflow-x-auto">
            <SegmentedTabs
              value={activeTab}
              options={tabOptions}
              onChange={setActiveTab}
              className={slot("tabs")}
            />
          </div>

          {activeTab === "settings" && (
            <OrganizationSettingsCard
              organization={fullOrg}
              hideSlug={hideSlug}
              onUpdated={async () => {
                await loadOrganizationsAndActive();
              }}
              onDeleted={async () => {
                await loadOrganizationsAndActive();
                await onDeleteSuccess?.();
              }}
              onLeft={async () => {
                await loadOrganizationsAndActive();
                await onLeaveSuccess?.();
              }}
              onError={onError}
              classNames={classNames}
            />
          )}

          {activeTab === "members" && (
            <MembersCard
              organization={fullOrg}
              members={fullOrg.members}
              onChanged={loadOrganizationsAndActive}
              onError={onError}
              classNames={classNames}
            />
          )}

          {activeTab === "invitations" && (
            <InvitationsCard
              organization={fullOrg}
              invitations={fullOrg.invitations}
              teams={fullOrg.teams}
              onChanged={loadOrganizationsAndActive}
              onError={onError}
              classNames={classNames}
            />
          )}

          {activeTab === "teams" && (
            <TeamsCard
              organization={fullOrg}
              teams={fullOrg.teams}
              members={fullOrg.members}
              onChanged={loadOrganizationsAndActive}
              onError={onError}
              classNames={classNames}
            />
          )}

          {activeTab === "roles" && (
            <RolesCard
              organization={fullOrg}
              onChanged={loadOrganizationsAndActive}
              onError={onError}
              classNames={classNames}
            />
          )}

          {activeTab === "api-keys" && showApiKeys && (
            <OrganizationApiKeysCard
              organization={fullOrg}
              onChanged={loadOrganizationsAndActive}
              onError={onError}
              classNames={classNames}
            />
          )}
        </>
      )}

      <CreateOrganizationDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        hideSlug={hideSlug}
        onError={onError}
        onSuccess={async (created) => {
          await loadOrganizationsAndActive();
          await onCreateSuccess?.(created);
        }}
        classNames={classNames}
      />
    </div>
  );
}
