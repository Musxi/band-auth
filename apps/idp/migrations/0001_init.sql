-- 由 packages/auth/scripts/generate-d1-sql.ts 生成，请勿手改。
-- Better Auth schema 以 packages/auth 安装的版本为准（better-auth 1.7.29 + @better-auth/oauth-provider 1.7.29）。
-- 应用：wrangler d1 migrations apply idp-db --remote

create table "user" ("id" text not null primary key, "name" text not null, "email" text not null, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null, "role" text, "banned" integer, "banReason" text, "banExpires" date, "twoFactorEnabled" integer, "username" text, "displayUsername" text, "phoneNumber" text, "phoneNumberVerified" integer, "isAnonymous" integer, "stripeCustomerId" text, "poolId" text, "locale" text, "department" text);

create table "session" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique, "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade, "impersonatedBy" text, "activeOrganizationId" text, "activeTeamId" text, "poolId" text);

create table "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" date, "refreshTokenExpiresAt" date, "scope" text, "password" text, "createdAt" date not null, "updatedAt" date not null, "poolId" text);

create table "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" date not null, "createdAt" date not null, "updatedAt" date not null, "poolId" text);

create table "jwks" ("id" text not null primary key, "publicKey" text not null, "privateKey" text not null, "createdAt" date not null, "expiresAt" date, "alg" text, "crv" text, "poolId" text);

create table "oauthClient" ("id" text not null primary key, "clientId" text not null unique, "clientSecret" text, "clientDiscoveryId" text, "disabled" integer, "skipConsent" integer, "enableEndSession" integer, "subjectType" text, "scopes" text, "clientCredentialsScopes" text, "userId" text references "user" ("id") on delete cascade, "createdAt" date, "updatedAt" date, "name" text, "uri" text, "icon" text, "contacts" text, "tos" text, "policy" text, "softwareId" text, "softwareVersion" text, "softwareStatement" text, "redirectUris" text not null, "postLogoutRedirectUris" text, "backchannelLogoutUri" text, "backchannelLogoutSessionRequired" integer, "tokenEndpointAuthMethod" text, "applicationType" text, "jwks" text, "jwksUri" text, "grantTypes" text, "responseTypes" text, "requirePKCE" integer, "dpopBoundAccessTokens" integer, "referenceId" text, "metadata" text, "poolId" text);

create table "oauthResource" ("id" text not null primary key, "identifier" text not null unique, "name" text not null, "accessTokenTtl" integer, "refreshTokenTtl" integer, "signingAlgorithm" text, "signingKeyId" text, "allowedScopes" text, "customClaims" text, "dpopBoundAccessTokensRequired" integer, "disabled" integer, "createdAt" date, "updatedAt" date, "policyVersion" integer, "metadata" text, "poolId" text);

create table "oauthClientResource" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "resourceId" text not null references "oauthResource" ("identifier") on delete cascade, "metadata" text, "createdAt" date, "poolId" text);

create table "oauthRefreshToken" ("id" text not null primary key, "token" text not null unique, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "sessionId" text references "session" ("id") on delete set null, "userId" text not null references "user" ("id") on delete cascade, "referenceId" text, "authorizationCodeId" text, "resources" text, "requestedUserInfoClaims" text, "expiresAt" date not null, "createdAt" date not null, "revoked" date, "rotatedAt" date, "rotationReplayResponse" text, "rotationReplayExpiresAt" date, "authTime" date, "confirmation" text, "scopes" text not null, "poolId" text);

create table "oauthAccessToken" ("id" text not null primary key, "token" text not null unique, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "sessionId" text references "session" ("id") on delete set null, "userId" text references "user" ("id") on delete cascade, "referenceId" text, "authorizationCodeId" text, "resources" text, "requestedUserInfoClaims" text, "refreshId" text references "oauthRefreshToken" ("id") on delete cascade, "expiresAt" date not null, "createdAt" date not null, "revoked" date, "confirmation" text, "scopes" text not null, "poolId" text);

create table "oauthConsent" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "userId" text references "user" ("id") on delete cascade, "referenceId" text, "resources" text, "requestedUserInfoClaims" text, "scopes" text not null, "createdAt" date not null, "updatedAt" date not null, "poolId" text);

create table "oauthClientAssertion" ("id" text not null primary key, "expiresAt" date not null, "poolId" text);

create table "twoFactor" ("id" text not null primary key, "secret" text not null, "backupCodes" text not null, "userId" text not null references "user" ("id") on delete cascade, "verified" integer, "failedVerificationCount" integer, "lockedUntil" date, "poolId" text);

create table "passkey" ("id" text not null primary key, "name" text, "publicKey" text not null, "userId" text not null references "user" ("id") on delete cascade, "credentialID" text not null, "counter" integer not null, "deviceType" text not null, "backedUp" integer not null, "transports" text, "createdAt" date, "aaguid" text, "poolId" text);

create table "organization" ("id" text not null primary key, "name" text not null, "slug" text not null, "logo" text, "createdAt" date not null, "metadata" text, "poolId" text);

create table "organizationRole" ("id" text not null primary key, "organizationId" text not null references "organization" ("id") on delete cascade, "role" text not null, "permission" text not null, "createdAt" date not null, "updatedAt" date, "poolId" text);

create table "team" ("id" text not null primary key, "name" text not null, "memberCount" integer not null, "organizationId" text not null references "organization" ("id") on delete cascade, "createdAt" date not null, "updatedAt" date, "poolId" text);

create table "teamMember" ("id" text not null primary key, "teamId" text not null references "team" ("id") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "membershipKey" text unique, "createdAt" date, "poolId" text);

create table "member" ("id" text not null primary key, "organizationId" text not null references "organization" ("id") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "role" text not null, "createdAt" date not null, "poolId" text);

create table "invitation" ("id" text not null primary key, "organizationId" text not null references "organization" ("id") on delete cascade, "email" text not null, "role" text, "teamId" text, "status" text not null, "expiresAt" date not null, "createdAt" date not null, "inviterId" text not null references "user" ("id") on delete cascade, "poolId" text);

create table "ssoProvider" ("id" text not null primary key, "issuer" text not null, "oidcConfig" text, "samlConfig" text, "userId" text not null references "user" ("id") on delete cascade, "providerId" text not null, "organizationId" text, "domain" text not null, "poolId" text);

create table "apikey" ("id" text not null primary key, "configId" text not null, "name" text, "start" text, "referenceId" text not null, "prefix" text, "key" text not null, "refillInterval" integer, "refillAmount" integer, "lastRefillAt" date, "enabled" integer, "rateLimitEnabled" integer, "rateLimitTimeWindow" integer, "rateLimitMax" integer, "requestCount" integer, "remaining" integer, "lastRequest" date, "expiresAt" date, "createdAt" date not null, "updatedAt" date not null, "permissions" text, "metadata" text, "poolId" text);

create table "deviceCode" ("id" text not null primary key, "deviceCode" text not null, "userCode" text not null, "userId" text, "expiresAt" date not null, "status" text not null, "lastPolledAt" date, "pollingInterval" integer, "clientId" text, "scope" text, "poolId" text);

create table "cidTenant" ("id" text not null primary key, "name" text not null, "slug" text not null unique, "status" text not null, "createdBy" text, "createdAt" date not null, "updatedAt" date not null);

create table "cidUserPool" ("id" text not null primary key, "tenantId" text not null references "cidTenant" ("id") on delete cascade, "slug" text not null, "name" text not null, "isDefault" integer not null, "signupEnabled" integer not null, "subScope" text not null, "loginMethodsJson" text, "brandingJson" text, "capabilitiesJson" text, "smsGatewayJson" text, "createdAt" date not null, "updatedAt" date not null);

create table "cidTenantDomain" ("id" text not null primary key, "hostname" text not null unique, "tenantId" text not null references "cidTenant" ("id") on delete cascade, "poolId" text not null references "cidUserPool" ("id") on delete cascade, "kind" text not null, "status" text not null, "cfHostnameId" text, "sslStatus" text, "verificationJson" text, "createdAt" date not null, "updatedAt" date not null);

create table "cidPlatformSettings" ("id" text not null primary key, "key" text not null unique, "tenantSelfSignup" integer not null, "updatedBy" text, "updatedAt" date not null);

create table "cidTenantSite" ("id" text not null primary key, "tenantId" text not null references "cidTenant" ("id") on delete cascade, "poolId" text, "authDomainId" text, "clientId" text not null unique references "oauthClient" ("clientId") on delete cascade, "displayName" text not null, "status" text not null, "subStrategy" text not null, "allowlistedRedirectHosts" text not null, "domain" text, "logoUrl" text, "contactEmail" text, "loginUiMode" text, "customLoginUrl" text, "customAccountUrl" text, "allowedCorsOriginsJson" text, "m2mScopesJson" text, "verified" integer not null, "requireRealEmail" integer not null, "allowedEmailDomainsJson" text, "introspectionMode" text not null, "secretOverlapExpiresAt" date, "deletedAt" date, "createdAt" date not null, "updatedAt" date not null);

create table "cidTenantMembership" ("id" text not null primary key, "tenantId" text not null references "cidTenant" ("id") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "status" text not null, "joinedAt" date, "removedAt" date);

create table "cidSiteGrant" ("id" text not null primary key, "siteId" text not null references "cidTenantSite" ("id") on delete cascade, "poolId" text, "userId" text not null references "user" ("id") on delete cascade, "status" text not null, "grantedAt" date not null, "revokedAt" date);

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

create table "cidAdminStepUp" ("id" text not null primary key, "sessionId" text not null unique references "session" ("id") on delete cascade, "poolId" text, "userId" text not null references "user" ("id") on delete cascade, "verifiedAt" date not null, "expiresAt" date not null);

create table "cidBlindMatchQuota" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "dayKey" text not null, "count" integer not null, "updatedAt" date not null);

create table "cidAuditLog" ("id" text not null primary key, "actorId" text, "actorRole" text, "action" text not null, "tenantId" text, "poolId" text, "siteId" text, "targetType" text not null, "targetId" text, "result" text not null, "reason" text, "targetSnapshotJson" text, "ipHash" text, "createdAt" date not null);

create table "cidEventOutbox" ("id" text not null primary key, "eventType" text not null, "clientId" text not null, "poolId" text, "webhookId" text, "payloadJson" text not null, "attempts" integer not null, "nextAttemptAt" date not null, "status" text not null, "createdAt" date not null);

create table "cidTenantWebhook" ("id" text not null primary key, "tenantId" text not null references "cidTenant" ("id") on delete cascade, "poolId" text not null references "cidUserPool" ("id") on delete cascade, "siteId" text references "cidTenantSite" ("id") on delete cascade, "url" text not null, "eventsJson" text not null, "secretEnc" text not null, "prevSecretEnc" text, "prevSecretExpiresAt" date, "status" text not null, "createdAt" date not null, "updatedAt" date not null);

create table "cidEventReceipt" ("id" text not null primary key, "outboxId" text not null references "cidEventOutbox" ("id") on delete cascade, "clientId" text not null, "status" text not null, "latencyMs" integer, "receivedAt" date not null);

create table "cidDeletedIdentityTombstone" ("id" text not null primary key, "poolId" text, "identifierType" text not null, "identifierHmac" text not null, "createdAt" date not null, "expiresAt" date not null);

create table "cidAccountDeletionRequest" ("id" text not null primary key, "userId" text not null unique references "user" ("id") on delete cascade, "poolId" text, "status" text not null, "reason" text, "requestedAt" date not null, "scheduledDeleteAt" date not null, "cancelledAt" date, "completedAt" date);

create table "cidEmailChangeRequest" ("id" text not null primary key, "userId" text not null references "user" ("id") on delete cascade, "poolId" text, "currentEmail" text not null, "newEmail" text not null, "conflictUserId" text, "tokenHash" text not null unique, "status" text not null, "expiresAt" date not null, "createdAt" date not null, "confirmedAt" date);

create table "cidSmsQuota" ("id" text not null primary key, "poolId" text, "phoneHash" text not null, "dayKey" text not null, "count" integer not null, "lastSentAt" date not null, "updatedAt" date not null);

create table "cidAccountClaim" ("id" text not null primary key, "userId" text not null references "user" ("id") on delete cascade, "poolId" text, "providerId" text not null, "email" text not null, "status" text not null, "expiresAt" date not null, "createdAt" date not null, "resolvedAt" date);

create table "cidSsoTenantBinding" ("id" text not null primary key, "tenantId" text not null references "cidTenant" ("id") on delete cascade, "poolId" text, "providerId" text not null, "organizationId" text, "enabled" integer not null, "createdBy" text not null, "createdAt" date not null);

create table "cidScimTenantToken" ("id" text not null primary key, "tenantId" text not null references "cidTenant" ("id") on delete cascade, "poolId" text, "connectionId" text not null, "tokenHash" text not null unique, "tokenPrefix" text not null, "scopesJson" text not null, "enabled" integer not null, "createdBy" text not null, "createdAt" date not null, "revokedAt" date);

create table "cidUpgradeRun" ("id" text not null primary key, "fromVersion" text not null, "toVersion" text not null, "status" text not null, "branchName" text not null, "prNumber" integer, "prUrl" text, "reusedRenovatePr" integer not null, "workflowRunId" text, "headSha" text, "triggeredBy" text not null, "triggeredReason" text not null, "bypassCooldown" integer not null, "approvedBy" text, "approvedAt" date, "acknowledgedSchemaDiff" integer not null, "checksJson" text not null, "schemaDiffSql" text, "hasDestructiveDdl" integer not null, "oidcJtiUsed" text, "errorMessage" text, "createdAt" date not null, "updatedAt" date not null, "expiresAt" date not null);

create table "scimManagedConnection" ("id" text not null primary key, "creationRequestId" text not null unique, "connectionId" text not null unique, "provisioningDomainId" text not null, "status" text not null, "revision" integer not null, "createdAt" date not null, "createdBy" text not null, "decommissionStartedAt" date, "decommissionStartedBy" text, "decommissionedAt" date, "decommissionedBy" text, "poolId" text);

create table "scimManagedCredential" ("id" text not null primary key, "connectionRecordId" text not null references "scimManagedConnection" ("id") on delete cascade, "credentialId" text not null unique, "tokenDigest" text not null, "hashVersion" text not null, "activeSlotKey" text not null unique, "status" text not null, "serializedScopes" text not null, "expiresAt" date not null, "createdAt" date not null, "createdBy" text not null, "lastUsedAt" date, "revokedAt" date, "revokedBy" text, "decommissionedAt" date, "poolId" text);

create table "scimManagedConnectionEvent" ("id" text not null primary key, "connectionRecordId" text not null references "scimManagedConnection" ("id") on delete cascade, "eventKey" text not null unique, "sequence" integer not null, "type" text not null, "actorId" text not null, "credentialId" text, "createdAt" date not null, "poolId" text);

create table "scimConnectionBinding" ("id" text not null primary key, "connectionId" text not null, "connectionKey" text not null unique, "provisioningDomainId" text not null, "createdAt" date not null, "decommissionedAt" date, "decommissionStatus" text not null, "decommissionCursorUserId" text, "decommissionReconciledUserCount" integer not null, "decommissionBatchCount" integer not null, "decommissionRevision" integer not null, "decommissionCompletedAt" date, "decommissionLeaseId" text, "decommissionLeaseExpiresAt" date, "poolId" text);

create table "scimIdentityTombstone" ("id" text not null primary key, "connectionId" text not null, "provisioningDomainId" text not null, "externalId" text not null, "externalIdKey" text not null unique, "userId" text not null references "user" ("id") on delete cascade, "profile" text not null, "deletedAt" date not null, "poolId" text);

create table "scimSubject" ("id" text not null primary key, "userId" text not null unique references "user" ("id") on delete cascade, "profileSourceId" text, "revision" integer not null, "createdAt" date not null, "updatedAt" date not null, "poolId" text);

create table "scimUser" ("id" text not null primary key, "connectionId" text not null, "provisioningDomainId" text not null, "userId" text not null references "user" ("id") on delete cascade, "connectionUserKey" text not null unique, "userName" text not null, "userNameKey" text not null unique, "primaryEmail" text not null, "workEmailValueIndex" text not null, "emailValueIndex" text not null, "displayName" text not null, "formattedName" text not null, "givenName" text, "familyName" text, "serializedEmails" text not null, "serializedAttributes" text, "externalId" text, "externalIdKey" text unique, "active" integer not null, "orderKey" text not null unique, "createdAt" date not null, "updatedAt" date not null, "poolId" text);

create table "scimProjectionGrant" ("id" text not null primary key, "connectionId" text not null, "provisioningDomainId" text not null, "scimUserId" text not null references "scimUser" ("id") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "sourceKind" text not null, "sourceId" text not null, "sourceValue" text, "role" text not null, "grantKey" text not null unique, "createdAt" date not null, "updatedAt" date not null, "poolId" text);

create table "scimGroup" ("id" text not null primary key, "connectionId" text not null, "provisioningDomainId" text not null, "revision" integer not null, "displayName" text not null, "displayNameKey" text not null unique, "externalId" text, "externalIdKey" text unique, "orderKey" text not null unique, "createdAt" date not null, "updatedAt" date not null, "poolId" text);

create table "scimGroupMember" ("id" text not null primary key, "connectionId" text not null, "groupId" text not null references "scimGroup" ("id") on delete cascade, "scimUserId" text not null references "scimUser" ("id") on delete cascade, "membershipKey" text not null unique, "createdAt" date not null, "poolId" text);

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

create index "organizationRole_organizationId_idx" on "organizationRole" ("organizationId");

create index "organizationRole_role_idx" on "organizationRole" ("role");

create index "team_organizationId_idx" on "team" ("organizationId");

create index "teamMember_teamId_idx" on "teamMember" ("teamId");

create index "teamMember_userId_idx" on "teamMember" ("userId");

create index "member_organizationId_idx" on "member" ("organizationId");

create index "member_userId_idx" on "member" ("userId");

create index "invitation_organizationId_idx" on "invitation" ("organizationId");

create index "invitation_email_idx" on "invitation" ("email");

create index "apikey_configId_idx" on "apikey" ("configId");

create index "apikey_referenceId_idx" on "apikey" ("referenceId");

create index "apikey_key_idx" on "apikey" ("key");

create index "scimManagedConnection_provisioningDomainId_idx" on "scimManagedConnection" ("provisioningDomainId");

create index "scimManagedCredential_connectionRecordId_idx" on "scimManagedCredential" ("connectionRecordId");

create index "scimManagedConnectionEvent_connectionRecordId_idx" on "scimManagedConnectionEvent" ("connectionRecordId");

create index "scimConnectionBinding_connectionId_idx" on "scimConnectionBinding" ("connectionId");

create index "scimIdentityTombstone_connectionId_idx" on "scimIdentityTombstone" ("connectionId");

create index "scimIdentityTombstone_provisioningDomainId_idx" on "scimIdentityTombstone" ("provisioningDomainId");

create index "scimIdentityTombstone_userId_idx" on "scimIdentityTombstone" ("userId");

create index "scimSubject_profileSourceId_idx" on "scimSubject" ("profileSourceId");

create index "scimUser_connectionId_idx" on "scimUser" ("connectionId");

create index "scimUser_provisioningDomainId_idx" on "scimUser" ("provisioningDomainId");

create index "scimUser_userId_idx" on "scimUser" ("userId");

create index "scimProjectionGrant_connectionId_idx" on "scimProjectionGrant" ("connectionId");

create index "scimProjectionGrant_provisioningDomainId_idx" on "scimProjectionGrant" ("provisioningDomainId");

create index "scimProjectionGrant_scimUserId_idx" on "scimProjectionGrant" ("scimUserId");

create index "scimProjectionGrant_userId_idx" on "scimProjectionGrant" ("userId");

create index "scimGroup_connectionId_idx" on "scimGroup" ("connectionId");

create index "scimGroup_provisioningDomainId_idx" on "scimGroup" ("provisioningDomainId");

create index "scimGroupMember_connectionId_idx" on "scimGroupMember" ("connectionId");

create index "scimGroupMember_groupId_idx" on "scimGroupMember" ("groupId");

create index "scimGroupMember_scimUserId_idx" on "scimGroupMember" ("scimUserId");

create index "user_poolId_idx" on "user" ("poolId");

create unique index "user_poolId_email_uidx" on "user" ("poolId", "email");

create unique index "user_poolId_username_uidx" on "user" ("poolId", "username");

create unique index "user_poolId_phoneNumber_uidx" on "user" ("poolId", "phoneNumber");

create index "session_poolId_idx" on "session" ("poolId");

create index "account_poolId_idx" on "account" ("poolId");

create unique index "account_poolId_providerId_accountId_uidx" on "account" ("poolId", "providerId", "accountId");

create index "verification_poolId_idx" on "verification" ("poolId");

create index "jwks_poolId_idx" on "jwks" ("poolId");

create index "oauthClient_poolId_idx" on "oauthClient" ("poolId");

create index "oauthResource_poolId_idx" on "oauthResource" ("poolId");

create unique index "oauthClientResource_clientId_resourceId_uidx" on "oauthClientResource" ("clientId", "resourceId");

create index "oauthClientResource_poolId_idx" on "oauthClientResource" ("poolId");

create index "oauthRefreshToken_poolId_idx" on "oauthRefreshToken" ("poolId");

create index "oauthAccessToken_poolId_idx" on "oauthAccessToken" ("poolId");

create index "oauthConsent_poolId_idx" on "oauthConsent" ("poolId");

create index "oauthClientAssertion_poolId_idx" on "oauthClientAssertion" ("poolId");

create index "twoFactor_poolId_idx" on "twoFactor" ("poolId");

create index "passkey_poolId_idx" on "passkey" ("poolId");

create index "organization_poolId_idx" on "organization" ("poolId");

create unique index "organization_poolId_slug_uidx" on "organization" ("poolId", "slug");

create index "organizationRole_poolId_idx" on "organizationRole" ("poolId");

create index "team_poolId_idx" on "team" ("poolId");

create index "teamMember_poolId_idx" on "teamMember" ("poolId");

create index "member_poolId_idx" on "member" ("poolId");

create index "invitation_poolId_idx" on "invitation" ("poolId");

create index "ssoProvider_poolId_idx" on "ssoProvider" ("poolId");

create unique index "ssoProvider_poolId_providerId_uidx" on "ssoProvider" ("poolId", "providerId");

create index "apikey_poolId_idx" on "apikey" ("poolId");

create unique index "deviceCode_deviceCode_uidx" on "deviceCode" ("deviceCode");

create unique index "deviceCode_userCode_uidx" on "deviceCode" ("userCode");

create index "deviceCode_poolId_idx" on "deviceCode" ("poolId");

create unique index "cidUserPool_tenantId_slug_uidx" on "cidUserPool" ("tenantId", "slug");

create index "cidUserPool_tenantId_idx" on "cidUserPool" ("tenantId");

create index "cidTenantDomain_tenantId_idx" on "cidTenantDomain" ("tenantId");

create index "cidTenantDomain_poolId_idx" on "cidTenantDomain" ("poolId");

create index "cidTenantDomain_status_idx" on "cidTenantDomain" ("status");

create index "cidTenantSite_tenantId_idx" on "cidTenantSite" ("tenantId");

create index "cidTenantSite_poolId_idx" on "cidTenantSite" ("poolId");

create unique index "cidTenantMembership_tenantId_userId_uidx" on "cidTenantMembership" ("tenantId", "userId");

create index "cidTenantMembership_userId_idx" on "cidTenantMembership" ("userId");

create unique index "cidSiteGrant_siteId_userId_uidx" on "cidSiteGrant" ("siteId", "userId");

create index "cidSiteGrant_poolId_idx" on "cidSiteGrant" ("poolId");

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

create index "cidAdminStepUp_poolId_idx" on "cidAdminStepUp" ("poolId");

create unique index "cidBlindMatchQuota_clientId_dayKey_uidx" on "cidBlindMatchQuota" ("clientId", "dayKey");

create index "cidAuditLog_createdAt_idx" on "cidAuditLog" ("createdAt");

create index "cidAuditLog_tenantId_createdAt_idx" on "cidAuditLog" ("tenantId", "createdAt");

create index "cidAuditLog_poolId_createdAt_idx" on "cidAuditLog" ("poolId", "createdAt");

create index "cidAuditLog_siteId_createdAt_idx" on "cidAuditLog" ("siteId", "createdAt");

create index "cidAuditLog_actorId_createdAt_idx" on "cidAuditLog" ("actorId", "createdAt");

create index "cidEventOutbox_status_nextAttemptAt_idx" on "cidEventOutbox" ("status", "nextAttemptAt");

create index "cidEventOutbox_poolId_idx" on "cidEventOutbox" ("poolId");

create index "cidEventOutbox_webhookId_idx" on "cidEventOutbox" ("webhookId");

create index "cidTenantWebhook_tenantId_idx" on "cidTenantWebhook" ("tenantId");

create index "cidTenantWebhook_poolId_idx" on "cidTenantWebhook" ("poolId");

create index "cidTenantWebhook_siteId_idx" on "cidTenantWebhook" ("siteId");

create index "cidTenantWebhook_status_idx" on "cidTenantWebhook" ("status");

create index "cidEventReceipt_outboxId_idx" on "cidEventReceipt" ("outboxId");

create index "cidDeletedIdentityTombstone_identifierHmac_idx" on "cidDeletedIdentityTombstone" ("identifierHmac");

create index "cidDeletedIdentityTombstone_poolId_idx" on "cidDeletedIdentityTombstone" ("poolId");

create index "cidAccountDeletionRequest_status_scheduledDeleteAt_idx" on "cidAccountDeletionRequest" ("status", "scheduledDeleteAt");

create index "cidAccountDeletionRequest_poolId_idx" on "cidAccountDeletionRequest" ("poolId");

create index "cidEmailChangeRequest_userId_idx" on "cidEmailChangeRequest" ("userId");

create index "cidEmailChangeRequest_poolId_idx" on "cidEmailChangeRequest" ("poolId");

create index "cidSmsQuota_phoneHash_dayKey_idx" on "cidSmsQuota" ("phoneHash", "dayKey");

create index "cidSmsQuota_poolId_phoneHash_dayKey_idx" on "cidSmsQuota" ("poolId", "phoneHash", "dayKey");

create index "cidSmsQuota_poolId_idx" on "cidSmsQuota" ("poolId");

create index "cidAccountClaim_userId_idx" on "cidAccountClaim" ("userId");

create index "cidAccountClaim_poolId_idx" on "cidAccountClaim" ("poolId");

create unique index "cidSsoTenantBinding_poolId_providerId_uidx" on "cidSsoTenantBinding" ("poolId", "providerId");

create index "cidSsoTenantBinding_tenantId_idx" on "cidSsoTenantBinding" ("tenantId");

create index "cidSsoTenantBinding_poolId_idx" on "cidSsoTenantBinding" ("poolId");

create index "cidScimTenantToken_tenantId_connectionId_idx" on "cidScimTenantToken" ("tenantId", "connectionId");

create index "cidScimTenantToken_poolId_idx" on "cidScimTenantToken" ("poolId");

create index "cidUpgradeRun_status_createdAt_idx" on "cidUpgradeRun" ("status", "createdAt");

create index "cidUpgradeRun_toVersion_createdAt_idx" on "cidUpgradeRun" ("toVersion", "createdAt");

create index "scimManagedConnection_poolId_idx" on "scimManagedConnection" ("poolId");

create index "scimManagedCredential_poolId_idx" on "scimManagedCredential" ("poolId");

create index "scimManagedConnectionEvent_poolId_idx" on "scimManagedConnectionEvent" ("poolId");

create index "scimConnectionBinding_poolId_idx" on "scimConnectionBinding" ("poolId");

create index "scimIdentityTombstone_poolId_idx" on "scimIdentityTombstone" ("poolId");

create index "scimSubject_poolId_idx" on "scimSubject" ("poolId");

create index "scimUser_poolId_idx" on "scimUser" ("poolId");

create index "scimProjectionGrant_poolId_idx" on "scimProjectionGrant" ("poolId");

create index "scimGroup_poolId_idx" on "scimGroup" ("poolId");

create index "scimGroupMember_poolId_idx" on "scimGroupMember" ("poolId");
