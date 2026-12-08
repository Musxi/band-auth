-- @band-auth/server D1 会话存储与 Back-Channel Logout jti 幂等表
-- 存量表升级滑动会话绝对上限字段可执行：
-- alter table "auth_server_sessions" add column "absoluteExpiresAt" integer;
create table if not exists "auth_server_sessions" (
  "id" text primary key not null,
  "sub" text not null,
  "sid" text,
  "idToken" text,
  "claimsJson" text not null,
  "expiresAt" integer not null,
  "createdAt" integer not null,
  "absoluteExpiresAt" integer
);

create index if not exists "idx_auth_server_sessions_sid"
  on "auth_server_sessions" ("sid");

create index if not exists "idx_auth_server_sessions_sub"
  on "auth_server_sessions" ("sub");

create index if not exists "idx_auth_server_sessions_expires"
  on "auth_server_sessions" ("expiresAt");

create table if not exists "auth_logout_jti" (
  "jti" text primary key not null,
  "expiresAt" integer not null
);

create index if not exists "idx_auth_logout_jti_expires"
  on "auth_logout_jti" ("expiresAt");
