// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useMemo, useState, type JSX } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, SegmentedTabs, type SegmentedOption } from "@idp/ui";
import { useBandAuth } from "../auth-context.js";
import { useAdminEnv } from "./admin-shared.js";
import type { AdminComponentBaseProps } from "./admin-types.js";
import { ApiKeysManagement } from "./api-keys-management.js";
import { AuditLogViewer } from "./audit-log-viewer.js";
import { InvitationsManagement } from "./invitations-management.js";
import { OrganizationsManagement } from "./organizations-management.js";
import { RolesPermissions } from "./roles-permissions.js";
import { SessionsManagement } from "./sessions-management.js";
import { SsoScimPortal } from "./sso-scim-portal.js";
import { TeamsManagement } from "./teams-management.js";
import { UsersManagement } from "./users-management.js";
import { WebhooksManagement } from "./webhooks-management.js";
import type { BandAuthAdminClient } from "./widget-client.js";

export type AdminConsoleTab =
  | "users"
  | "roles"
  | "organizations"
  | "teams"
  | "invitations"
  | "api-keys"
  | "sso"
  | "sessions"
  | "audit"
  | "webhooks";

export interface BandAuthAdminProps extends AdminComponentBaseProps {
  adminClient?: BandAuthAdminClient;
  tenantId?: string;
  poolId?: string;
  siteId?: string;
  organizationId?: string;
  defaultTab?: AdminConsoleTab;
  tab?: AdminConsoleTab;
  onTabChange?: (tab: AdminConsoleTab) => void;
  /** 可选白名单裁剪展示的管理标签 */
  tabs?: AdminConsoleTab[];
  allowImpersonate?: boolean;
}

/**
 * `@band-auth/react/admin` 一站式嵌入管理控制台：
 * 自动适配 `console` 与 `widget` 双传输层，整合用户、角色与 Claim、组织/团队/邀请、
 * API Keys、企业 SSO/SCIM、会话、审计日志与 Webhook 管理面板。
 */
export function BandAuthAdminConsole({
  adminClient: clientProp,
  tenantId,
  poolId,
  siteId,
  organizationId,
  defaultTab = "users",
  tab: tabProp,
  onTabChange,
  tabs: allowedTabs,
  allowImpersonate = true,
  ...baseProps
}: BandAuthAdminProps): JSX.Element {
  const { localization } = useBandAuth();
  const { adminClient, t, slot } = useAdminEnv({ ...baseProps, adminClient: clientProp });

  const [internalTab, setInternalTab] = useState<AdminConsoleTab>(defaultTab);
  const activeTab = tabProp ?? internalTab;

  const setTab = (next: AdminConsoleTab) => {
    if (tabProp === undefined) setInternalTab(next);
    onTabChange?.(next);
  };

  const tabOptions = useMemo<Array<SegmentedOption<AdminConsoleTab>>>(() => {
    const all: Array<SegmentedOption<AdminConsoleTab>> = [
      { value: "users", label: t.tabs.users },
      { value: "roles", label: t.tabs.roles },
      { value: "organizations", label: t.tabs.organizations },
      { value: "teams", label: t.tabs.teams },
      { value: "invitations", label: t.tabs.invitations },
      { value: "api-keys", label: t.tabs.apiKeys },
      { value: "sso", label: t.tabs.sso },
      { value: "sessions", label: t.tabs.sessions },
      { value: "audit", label: t.tabs.auditLogs },
      { value: "webhooks", label: t.tabs.webhooks },
    ];
    if (!allowedTabs || allowedTabs.length === 0) return all;
    const set = new Set(allowedTabs);
    return all.filter((opt) => set.has(opt.value));
  }, [allowedTabs, t.tabs]);

  const shared = {
    ...baseProps,
    adminClient,
  };

  return (
    <Card
      data-band-auth-admin=""
      data-transport={adminClient.transportKind}
      className={slot("card", `ba:w-full ba:max-w-6xl ${baseProps.className ?? ""}`)}
    >
      <CardHeader className={slot("header", "ba:space-y-3")}>
        <div>
          <CardTitle className={slot("title", "ba:text-lg ba:font-semibold")}>
            {localization.admin.title}
          </CardTitle>
          <CardDescription className={slot("description")}>
            {localization.admin.subtitle}
          </CardDescription>
        </div>
        <div className="ba:overflow-x-auto ba:pb-1">
          <SegmentedTabs value={activeTab} onChange={setTab} options={tabOptions} />
        </div>
      </CardHeader>

      <CardContent className={slot("content")}>
        {activeTab === "users" && (
          <UsersManagement
            {...shared}
            tenantId={tenantId}
            poolId={poolId}
            organizationId={organizationId}
            allowImpersonate={allowImpersonate}
          />
        )}
        {activeTab === "roles" && (
          <RolesPermissions {...shared} organizationId={organizationId} siteId={siteId} />
        )}
        {activeTab === "organizations" && <OrganizationsManagement {...shared} />}
        {activeTab === "teams" && <TeamsManagement {...shared} organizationId={organizationId} />}
        {activeTab === "invitations" && (
          <InvitationsManagement {...shared} organizationId={organizationId} />
        )}
        {activeTab === "api-keys" && (
          <ApiKeysManagement {...shared} organizationId={organizationId} />
        )}
        {activeTab === "sso" && (
          <SsoScimPortal {...shared} tenantId={tenantId} organizationId={organizationId} />
        )}
        {activeTab === "sessions" && (
          <SessionsManagement {...shared} tenantId={tenantId} poolId={poolId} />
        )}
        {activeTab === "audit" && (
          <AuditLogViewer {...shared} tenantId={tenantId} siteId={siteId} />
        )}
        {activeTab === "webhooks" && (
          <WebhooksManagement {...shared} tenantId={tenantId} poolId={poolId} siteId={siteId} />
        )}
      </CardContent>
    </Card>
  );
}
