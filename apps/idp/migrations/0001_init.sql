-- 由 packages/auth/scripts/generate-d1-sql.ts 生成，请勿手改。
-- Better Auth schema 以 packages/auth 安装的版本为准（better-auth 1.7.29 + @better-auth/oauth-provider 1.7.29）。
-- 应用：wrangler d1 migrations apply band-auth --remote

create table "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null, "role" text, "banned" integer, "banReason" text, "banExpires" date, "twoFactorEnabled" integer, "username" text unique, "displayUsername" text, "phoneNumber" text unique, "phoneNumberVerified" integer, "isAnonymous" integer);

create table "session" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique, "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade, "impersonatedBy" text);

create table "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" date, "refreshTokenExpiresAt" date, "scope" text, "password" text, "createdAt" date not null, "updatedAt" date not null);

create table "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" date not null, "createdAt" date not null, "updatedAt" date not null);

create table "jwks" ("id" text not null primary key, "publicKey" text not null, "privateKey" text not null, "createdAt" date not null, "expiresAt" date, "alg" text, "crv" text);

create table "oauthClient" ("id" text not null primary key, "clientId" text not null unique, "clientSecret" text, "clientDiscoveryId" text, "disabled" integer, "skipConsent" integer, "enableEndSession" integer, "subjectType" text, "scopes" text, "clientCredentialsScopes" text, "userId" text references "user" ("id") on delete cascade, "createdAt" date, "updatedAt" date, "name" text, "uri" text, "icon" text, "contacts" text, "tos" text, "policy" text, "softwareId" text, "softwareVersion" text, "softwareStatement" text, "redirectUris" text not null, "postLogoutRedirectUris" text, "backchannelLogoutUri" text, "backchannelLogoutSessionRequired" integer, "tokenEndpointAuthMethod" text, "applicationType" text, "jwks" text, "jwksUri" text, "grantTypes" text, "responseTypes" text, "requirePKCE" integer, "dpopBoundAccessTokens" integer, "referenceId" text, "metadata" text);

create table "oauthResource" ("id" text not null primary key, "identifier" text not null unique, "name" text not null, "accessTokenTtl" integer, "refreshTokenTtl" integer, "signingAlgorithm" text, "signingKeyId" text, "allowedScopes" text, "customClaims" text, "dpopBoundAccessTokensRequired" integer, "disabled" integer, "createdAt" date, "updatedAt" date, "policyVersion" integer, "metadata" text);

create table "oauthClientResource" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "resourceId" text not null references "oauthResource" ("identifier") on delete cascade, "metadata" text, "createdAt" date);

create table "oauthRefreshToken" ("id" text not null primary key, "token" text not null unique, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "sessionId" text references "session" ("id") on delete set null, "userId" text not null references "user" ("id") on delete cascade, "referenceId" text, "authorizationCodeId" text, "resources" text, "requestedUserInfoClaims" text, "expiresAt" date not null, "createdAt" date not null, "revoked" date, "rotatedAt" date, "rotationReplayResponse" text, "rotationReplayExpiresAt" date, "authTime" date, "confirmation" text, "scopes" text not null);

create table "oauthAccessToken" ("id" text not null primary key, "token" text not null unique, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "sessionId" text references "session" ("id") on delete set null, "userId" text references "user" ("id") on delete cascade, "referenceId" text, "authorizationCodeId" text, "resources" text, "requestedUserInfoClaims" text, "refreshId" text references "oauthRefreshToken" ("id") on delete cascade, "expiresAt" date not null, "createdAt" date not null, "revoked" date, "confirmation" text, "scopes" text not null);

create table "oauthConsent" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "userId" text references "user" ("id") on delete cascade, "referenceId" text, "resources" text, "requestedUserInfoClaims" text, "scopes" text not null, "createdAt" date not null, "updatedAt" date not null);

create table "oauthClientAssertion" ("id" text not null primary key, "expiresAt" date not null);

create table "twoFactor" ("id" text not null primary key, "secret" text not null, "backupCodes" text not null, "userId" text not null references "user" ("id") on delete cascade, "verified" integer, "failedVerificationCount" integer, "lockedUntil" date);

create table "passkey" ("id" text not null primary key, "name" text, "publicKey" text not null, "userId" text not null references "user" ("id") on delete cascade, "credentialID" text not null, "counter" integer not null, "deviceType" text not null, "backedUp" integer not null, "transports" text, "createdAt" date, "aaguid" text);

create table "cidTenant" ("id" text not null primary key, "name" text not null, "slug" text not null unique, "status" text not null, "createdBy" text, "createdAt" date not null, "updatedAt" date not null);

create table "cidTenantSite" ("id" text not null primary key, "tenantId" text not null references "cidTenant" ("id") on delete cascade, "clientId" text not null unique references "oauthClient" ("clientId") on delete cascade, "displayName" text not null, "status" text not null, "subStrategy" text not null, "allowlistedRedirectHosts" text not null, "domain" text, "logoUrl" text, "contactEmail" text, "verified" integer not null, "requireRealEmail" integer not null, "allowedEmailDomainsJson" text, "introspectionMode" text not null, "secretOverlapExpiresAt" date, "deletedAt" date, "createdAt" date not null, "updatedAt" date not null);

create table "cidTenantMembership" ("id" text not null primary key, "tenantId" text not null references "cidTenant" ("id") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "status" text not null, "joinedAt" date, "removedAt" date);

create table "cidSiteGrant" ("id" text not null primary key, "siteId" text not null references "cidTenantSite" ("id") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "status" text not null, "grantedAt" date not null, "revokedAt" date);

create table "cidPlatformPolicy" ("id" text not null primary key, "policyKey" text not null unique, "loginMethodsJson" text not null, "requireRealEmail" integer not null, "sessionTtl" integer not null, "silentSso" text not null, "subScope" text not null, "wechatAllowOpenidFallback" integer not null, "anonymousEnabled" integer not null, "securityConfigJson" text, "updatedBy" text, "updatedAt" date not null);

create table "cidTenantPolicy" ("id" text not null primary key, "tenantId" text not null unique references "cidTenant" ("id") on delete cascade, "loginMethodsJson" text, "requireRealEmail" integer not null, "sessionTtl" integer, "claimPolicyJson" text, "silentSso" text not null, "subScope" text not null, "updatedBy" text, "updatedAt" date not null);

create table "cidSitePolicy" ("id" text not null primary key, "siteId" text not null unique references "cidTenantSite" ("id") on delete cascade, "loginMethodsJson" text, "redirectUris" text, "brandingJson" text, "requireRealEmail" integer, "sessionTtl" integer, "claimPolicyJson" text, "silentSso" text, "subScope" text, "updatedBy" text, "updatedAt" date not null);

create table "cidTenantAdmin" ("id" text not null primary key, "tenantId" text not null references "cidTenant" ("id") on delete cascade, "siteId" text references "cidTenantSite" ("id") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "role" text not null, "grantedBy" text not null, "revokedAt" date, "createdAt" date not null);

create table "cidClientAdminGrant" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "grantedBy" text not null, "visibleFieldsJson" text, "revokedAt" date);

create table "cidClientUserBlock" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "blockedBy" text not null, "reason" text, "createdAt" date not null, "revokedAt" date);

create table "cidLoginMethod" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "method" text not null, "enabled" integer not null, "configJson" text, "updatedBy" text, "updatedAt" date not null);

create table "cidPreviewTicket" ("id" text not null primary key, "tenantId" text not null references "cidTenant" ("id") on delete cascade, "siteId" text not null references "cidTenantSite" ("id") on delete cascade, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "issuer" text not null, "redirectUri" text not null, "requestedBy" text not null, "status" text not null, "verifiedAt" date, "expiresAt" date not null, "createdAt" date not null);

create table "cidClaimDefinition" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "claimName" text not null, "valueType" text not null, "maxLength" integer not null, "tenantWritable" integer not null, "createdAt" date not null);

create table "cidUserSiteClaim" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "claimName" text not null, "valueJson" text not null, "source" text not null, "updatedBy" text, "updatedAt" date not null);

create table "cidAdminStepUp" ("id" text not null primary key, "sessionId" text not null unique references "session" ("id") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "verifiedAt" date not null, "expiresAt" date not null);

create table "cidBlindMatchQuota" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "dayKey" text not null, "count" integer not null, "updatedAt" date not null);

create table "cidAuditLog" ("id" text not null primary key, "actorId" text, "actorRole" text, "action" text not null, "tenantId" text, "siteId" text, "targetType" text not null, "targetId" text, "result" text not null, "reason" text, "targetSnapshotJson" text, "ipHash" text, "createdAt" date not null);

create table "cidEventOutbox" ("id" text not null primary key, "eventType" text not null, "clientId" text not null, "payloadJson" text not null, "attempts" integer not null, "nextAttemptAt" date not null, "status" text not null, "createdAt" date not null);

create table "cidEventReceipt" ("id" text not null primary key, "outboxId" text not null references "cidEventOutbox" ("id") on delete cascade, "clientId" text not null, "status" text not null, "latencyMs" integer, "receivedAt" date not null);

create table "cidDeletedIdentityTombstone" ("id" text not null primary key, "identifierType" text not null, "identifierHmac" text not null unique, "createdAt" date not null, "expiresAt" date not null);

create table "cidAccountDeletionRequest" ("id" text not null primary key, "userId" text not null unique references "user" ("id") on delete cascade, "status" text not null, "reason" text, "requestedAt" date not null, "scheduledDeleteAt" date not null, "cancelledAt" date, "completedAt" date);

create table "cidEmailChangeRequest" ("id" text not null primary key, "userId" text not null references "user" ("id") on delete cascade, "currentEmail" text not null, "newEmail" text not null, "conflictUserId" text, "tokenHash" text not null unique, "status" text not null, "expiresAt" date not null, "createdAt" date not null, "confirmedAt" date);

create table "cidSmsQuota" ("id" text not null primary key, "phoneHash" text not null, "dayKey" text not null, "count" integer not null, "lastSentAt" date not null, "updatedAt" date not null);

create table "cidAccountClaim" ("id" text not null primary key, "userId" text not null references "user" ("id") on delete cascade, "providerId" text not null, "email" text not null, "status" text not null, "expiresAt" date not null, "createdAt" date not null, "resolvedAt" date);

create table "rateLimit" ("id" text not null primary key, "key" text not null unique, "count" integer not null, "lastRequest" bigint not null);

create index "session_userId_idx" on "session" ("userId");

create index "account_userId_idx" on "account" ("userId");

create index "verification_identifier_idx" on "verification" ("identifier");

create index "oauthClient_userId_idx" on "oauthClient" ("userId");

create index "oauthClientResource_clientId_idx" on "oauthClientResource" ("clientId");

create index "oauthClientResource_resourceId_idx" on "oauthClientResource" ("resourceId");

create index "oauthRefreshToken_clientId_idx" on "oauthRefreshToken" ("clientId");

create index "oauthRefreshToken_sessionId_idx" on "oauthRefreshToken" ("sessionId");

create index "oauthRefreshToken_userId_idx" on "oauthRefreshToken" ("userId");

create index "oauthRefreshToken_authorizationCodeId_idx" on "oauthRefreshToken" ("authorizationCodeId");

create index "oauthAccessToken_clientId_idx" on "oauthAccessToken" ("clientId");

create index "oauthAccessToken_sessionId_idx" on "oauthAccessToken" ("sessionId");

create index "oauthAccessToken_userId_idx" on "oauthAccessToken" ("userId");

create index "oauthAccessToken_authorizationCodeId_idx" on "oauthAccessToken" ("authorizationCodeId");

create index "oauthAccessToken_refreshId_idx" on "oauthAccessToken" ("refreshId");

create index "oauthConsent_clientId_idx" on "oauthConsent" ("clientId");

create index "oauthConsent_userId_idx" on "oauthConsent" ("userId");

create index "twoFactor_secret_idx" on "twoFactor" ("secret");

create index "twoFactor_userId_idx" on "twoFactor" ("userId");

create index "passkey_userId_idx" on "passkey" ("userId");

create index "passkey_credentialID_idx" on "passkey" ("credentialID");

create unique index "oauthClientResource_clientId_resourceId_uidx" on "oauthClientResource" ("clientId", "resourceId");

create index "cidTenantSite_tenantId_idx" on "cidTenantSite" ("tenantId");

create unique index "cidTenantMembership_tenantId_userId_uidx" on "cidTenantMembership" ("tenantId", "userId");

create index "cidTenantMembership_userId_idx" on "cidTenantMembership" ("userId");

create unique index "cidSiteGrant_siteId_userId_uidx" on "cidSiteGrant" ("siteId", "userId");

create index "cidTenantAdmin_tenantId_userId_idx" on "cidTenantAdmin" ("tenantId", "userId");

create index "cidTenantAdmin_userId_idx" on "cidTenantAdmin" ("userId");

create unique index "cidClientAdminGrant_clientId_userId_uidx" on "cidClientAdminGrant" ("clientId", "userId");

create unique index "cidClientUserBlock_clientId_userId_uidx" on "cidClientUserBlock" ("clientId", "userId");

create unique index "cidLoginMethod_clientId_method_uidx" on "cidLoginMethod" ("clientId", "method");

create index "cidPreviewTicket_siteId_idx" on "cidPreviewTicket" ("siteId");

create index "cidPreviewTicket_clientId_idx" on "cidPreviewTicket" ("clientId");

create unique index "cidClaimDefinition_clientId_claimName_uidx" on "cidClaimDefinition" ("clientId", "claimName");

create unique index "cidUserSiteClaim_clientId_userId_claimName_uidx" on "cidUserSiteClaim" ("clientId", "userId", "claimName");

create index "cidAdminStepUp_userId_idx" on "cidAdminStepUp" ("userId");

create unique index "cidBlindMatchQuota_clientId_dayKey_uidx" on "cidBlindMatchQuota" ("clientId", "dayKey");

create index "cidAuditLog_createdAt_idx" on "cidAuditLog" ("createdAt");

create index "cidAuditLog_tenantId_createdAt_idx" on "cidAuditLog" ("tenantId", "createdAt");

create index "cidAuditLog_siteId_createdAt_idx" on "cidAuditLog" ("siteId", "createdAt");

create index "cidAuditLog_actorId_createdAt_idx" on "cidAuditLog" ("actorId", "createdAt");

create index "cidEventOutbox_status_nextAttemptAt_idx" on "cidEventOutbox" ("status", "nextAttemptAt");

create index "cidEventReceipt_outboxId_idx" on "cidEventReceipt" ("outboxId");

create index "cidAccountDeletionRequest_status_scheduledDeleteAt_idx" on "cidAccountDeletionRequest" ("status", "scheduledDeleteAt");

create index "cidEmailChangeRequest_userId_idx" on "cidEmailChangeRequest" ("userId");

create unique index "cidSmsQuota_phoneHash_dayKey_uidx" on "cidSmsQuota" ("phoneHash", "dayKey");

create index "cidAccountClaim_userId_idx" on "cidAccountClaim" ("userId");
