-- 工作空间管理员邀请，与用户池内的 organization invitation 分开存储。
create table "cidTenantAdminInvitation" (
  "id" text not null primary key,
  "tenantId" text not null references "cidTenant" ("id") on delete cascade,
  "email" text not null,
  "role" text not null,
  "accountPoolId" text not null,
  "tokenHash" text not null unique,
  "activeKey" text unique,
  "lastMutationId" text,
  "status" text not null,
  "expiresAt" date not null,
  "inviterId" text not null references "user" ("id") on delete cascade,
  "invitedUserId" text references "user" ("id") on delete cascade,
  "createdAt" date not null,
  "updatedAt" date not null,
  "acceptedAt" date,
  "revokedAt" date,
  "acceptanceId" text
);

create index "cidTenantAdminInvitation_tenantId_status_idx"
  on "cidTenantAdminInvitation" ("tenantId", "status");
create index "cidTenantAdminInvitation_tenantId_email_idx"
  on "cidTenantAdminInvitation" ("tenantId", "email");
create index "cidTenantAdminInvitation_inviterId_idx"
  on "cidTenantAdminInvitation" ("inviterId");
