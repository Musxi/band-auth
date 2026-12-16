-- 站点账户中心承载模式与业务站首页 URL（与登录承载模式解耦）。
-- accountUiMode：hosted / embedded / custom，应用层默认 hosted；
-- siteUrl：租户业务站首页，用于「返回网站」与安全回跳 origin 校验。
alter table "cidTenantSite" add column "accountUiMode" text;
alter table "cidTenantSite" add column "siteUrl" text;