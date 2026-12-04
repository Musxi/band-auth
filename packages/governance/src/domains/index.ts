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
import { buildPolicyEndpoints } from "./policies.ts";
import { buildPlatformSettingsEndpoints } from "./platform-settings.ts";
import { buildPoolEndpoints } from "./pools.ts";
import { buildSessionAndOutboxEndpoints } from "./sessions-outbox.ts";
import { buildSiteClaimsEndpoints } from "./site-claims.ts";
import { buildSiteDirectoryEndpoints } from "./site-directory.ts";
import { buildSiteSecretsAndPreviewEndpoints } from "./site-secrets-preview.ts";
import { buildSiteEndpoints } from "./sites.ts";
import { buildTenantDomainEndpoints } from "./tenant-domains.ts";
import { buildTenantEndpoints } from "./tenants.ts";
import { buildUpgradeLifecycleEndpoints } from "./upgrades-lifecycle.ts";
import { buildUpgradeTriggerEndpoints } from "./upgrades-trigger.ts";
import { buildUserGovernanceEndpoints } from "./users.ts";

export function buildAllGovernanceEndpoints(options: GovernancePluginOptions = {}) {
  return {
    ...buildAdminAuthEndpoints(options),
    ...buildPlatformSettingsEndpoints(options),
    ...buildPolicyEndpoints(options),
    ...buildTenantEndpoints(options),
    ...buildTenantDomainEndpoints(options),
    ...buildBrandingEndpoints(options),
    ...buildPoolEndpoints(options),
    ...buildSiteEndpoints(options),
    ...buildSiteSecretsAndPreviewEndpoints(options),
    ...buildSiteDirectoryEndpoints(options),
    ...buildSiteClaimsEndpoints(options),
    ...buildAdminsAndAuditEndpoints(options),
    ...buildAccountProfileEndpoints(options),
    ...buildAccountEmailEndpoints(options),
    ...buildAccountSecurityEndpoints(options),
    ...buildUserGovernanceEndpoints(options),
    ...buildSessionAndOutboxEndpoints(options),
    ...buildEnterpriseEndpoints(options),
    ...buildPublicLoginAndPolicyEndpoints(options),
    ...buildUpgradeTriggerEndpoints(options),
    ...buildUpgradeLifecycleEndpoints(options),
  };
}
