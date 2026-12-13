/**
 * 平台治理领域端点聚合入口：按业务领域组合全部 /platform/* 治理接口。
 */
import type { GovernancePluginOptions } from "../security.ts";
import { buildPublicLoginAndPolicyEndpoints } from "../policy-enforcement.ts";
import { buildAccountEmailEndpoints } from "./account-email.ts";
import { buildAccountProfileEndpoints } from "./account-profile.ts";
import { buildAccountSecurityEndpoints } from "./account-security.ts";
import { buildAdminAuthEndpoints } from "./admin-auth.ts";
import { buildAdminsAndAuditEndpoints } from "./admins-audit.ts";
import { buildBrandingEndpoints } from "./branding.ts";
import { buildEnterpriseEndpoints } from "./enterprise.ts";
import { buildM2mEndpoints } from "./m2m.ts";
import { buildPolicyEndpoints } from "./policies.ts";
import { buildPlatformSettingsEndpoints } from "./platform-settings.ts";
import { buildPoolEndpoints } from "./pools.ts";
import { buildSessionAndOutboxEndpoints } from "./sessions-outbox.ts";
import { buildSiteClaimsEndpoints } from "./site-claims.ts";
import { buildSiteDirectoryEndpoints } from "./site-directory.ts";
import { buildSiteSecretsAndPreviewEndpoints } from "./site-secrets-preview.ts";
import { buildSiteEndpoints } from "./sites.ts";
import { buildSmsGatewayEndpoints } from "./sms-gateway.ts";
import { buildSsoDiscoveryEndpoints } from "./sso-discovery.ts";
import { buildTenantDomainEndpoints } from "./tenant-domains.ts";
import { buildTenantWebhookEndpoints } from "./tenant-webhooks.ts";
import { buildTenantEndpoints } from "./tenants.ts";
import { buildUpgradeLifecycleEndpoints } from "./upgrades-lifecycle.ts";
import { buildUpgradeTriggerEndpoints } from "./upgrades-trigger.ts";
import { buildWorkspaceInvitationEndpoints } from "./workspace-invitations.ts";
import { buildUserCreateEndpoint } from "./users-create.ts";
import { buildUserManageEndpoints } from "./users-manage.ts";
import { buildUserGovernanceEndpoints } from "./users.ts";
import { buildWidgetEndpoints } from "./widgets.ts";

export function buildAllGovernanceEndpoints(options: GovernancePluginOptions = {}) {
  return {
    ...buildAdminAuthEndpoints(options),
    ...buildPlatformSettingsEndpoints(options),
    ...buildPolicyEndpoints(options),
    ...buildTenantEndpoints(options),
    ...buildWorkspaceInvitationEndpoints(options),
    ...buildTenantDomainEndpoints(options),
    ...buildTenantWebhookEndpoints(options),
    ...buildBrandingEndpoints(options),
    ...buildPoolEndpoints(options),
    ...buildSmsGatewayEndpoints(options),
    ...buildSsoDiscoveryEndpoints(options),
    ...buildSiteEndpoints(options),
    ...buildSiteSecretsAndPreviewEndpoints(options),
    ...buildSiteDirectoryEndpoints(options),
    ...buildSiteClaimsEndpoints(options),
    ...buildM2mEndpoints(options),
    ...buildWidgetEndpoints(options),
    ...buildAdminsAndAuditEndpoints(options),
    ...buildAccountProfileEndpoints(options),
    ...buildAccountEmailEndpoints(options),
    ...buildAccountSecurityEndpoints(options),
    ...buildUserCreateEndpoint(options),
    ...buildUserManageEndpoints(options),
    ...buildUserGovernanceEndpoints(options),
    ...buildSessionAndOutboxEndpoints(options),
    ...buildEnterpriseEndpoints(options),
    ...buildPublicLoginAndPolicyEndpoints(options),
    ...buildUpgradeTriggerEndpoints(options),
    ...buildUpgradeLifecycleEndpoints(options),
  };
}
