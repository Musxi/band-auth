-- 由 packages/auth/scripts/generate-d1-sql.ts 生成，请勿手改。
-- Better Auth schema 以 packages/auth 安装的版本为准（better-auth 1.7.29 + @better-auth/oauth-provider 1.7.29）。
-- 应用：wrangler d1 migrations apply zeph-auth --remote

create table "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null);

create table "session" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique, "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade);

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

create table "cidTenant" ("id" text not null primary key, "name" text not null, "slug" text not null unique, "status" text not null, "createdBy" text, "createdAt" date not null, "updatedAt" date not null);

create table "cidTenantSite" ("id" text not null primary key, "tenantId" text not null references "cidTenant" ("id") on delete cascade, "clientId" text not null unique references "oauthClient" ("clientId") on delete cascade, "displayName" text not null, "status" text not null, "subStrategy" text not null, "allowlistedRedirectHosts" text not null, "deletedAt" date, "createdAt" date not null);

create table "cidTenantMembership" ("id" text not null primary key, "tenantId" text not null references "cidTenant" ("id") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "status" text not null, "joinedAt" date, "removedAt" date);

create table "cidSiteGrant" ("id" text not null primary key, "siteId" text not null references "cidTenantSite" ("id") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "status" text not null, "grantedAt" date not null, "revokedAt" date);

create table "cidTenantPolicy" ("id" text not null primary key, "tenantId" text not null unique references "cidTenant" ("id") on delete cascade, "loginMethodsJson" text, "requireRealEmail" integer not null, "sessionTtl" integer, "claimPolicyJson" text, "silentSso" text not null, "subScope" text not null, "updatedBy" text, "updatedAt" date not null);

create table "cidSitePolicy" ("id" text not null primary key, "siteId" text not null unique references "cidTenantSite" ("id") on delete cascade, "loginMethodsJson" text, "redirectUris" text, "brandingJson" text, "silentSso" text, "subScope" text, "updatedBy" text, "updatedAt" date not null);

create table "cidClientAdminGrant" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "grantedBy" text not null, "revokedAt" date);

create table "cidClientUserBlock" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "blockedBy" text not null, "reason" text, "createdAt" date not null, "revokedAt" date);

create table "cidLoginMethod" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "method" text not null, "enabled" integer not null, "configJson" text, "updatedBy" text, "updatedAt" date not null);

create table "cidEventOutbox" ("id" text not null primary key, "eventType" text not null, "clientId" text not null, "payloadJson" text not null, "attempts" integer not null, "nextAttemptAt" date not null, "status" text not null, "createdAt" date not null);

create table "cidEventReceipt" ("id" text not null primary key, "outboxId" text not null references "cidEventOutbox" ("id") on delete cascade, "clientId" text not null, "status" text not null, "latencyMs" integer, "receivedAt" date not null);

create table "cidDeletedIdentityTombstone" ("id" text not null primary key, "identifierType" text not null, "identifierHmac" text not null unique, "createdAt" date not null, "expiresAt" date not null);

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

create unique index "oauthClientResource_clientId_resourceId_uidx" on "oauthClientResource" ("clientId", "resourceId");

create index "cidTenantSite_tenantId_idx" on "cidTenantSite" ("tenantId");

create unique index "cidTenantMembership_tenantId_userId_uidx" on "cidTenantMembership" ("tenantId", "userId");

create index "cidTenantMembership_userId_idx" on "cidTenantMembership" ("userId");

create unique index "cidSiteGrant_siteId_userId_uidx" on "cidSiteGrant" ("siteId", "userId");

create unique index "cidClientAdminGrant_clientId_userId_uidx" on "cidClientAdminGrant" ("clientId", "userId");

create unique index "cidClientUserBlock_clientId_userId_uidx" on "cidClientUserBlock" ("clientId", "userId");

create unique index "cidLoginMethod_clientId_method_uidx" on "cidLoginMethod" ("clientId", "method");

create index "cidEventOutbox_status_nextAttemptAt_idx" on "cidEventOutbox" ("status", "nextAttemptAt");

create index "cidEventReceipt_outboxId_idx" on "cidEventReceipt" ("outboxId");
