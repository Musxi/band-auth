# ADR-001：全局用户池 + 租户成员关系

- 状态：Superseded by [ADR-004](./ADR-004-user-pools.md)（2026-12-03）
- 取代说明：单全局用户池会导致不同租户及独立站点间的邮箱、口令、会话、封禁与身份状态互相耦合，且使平台主域名面向路人暴露统一身份库；现已升级为 [ADR-004「租户 → 用户池 → 应用三层隔离架构」](./ADR-004-user-pools.md)，每个认证域名或路径前缀归属唯一用户池，由适配器层自动按 `poolId` 隔离。以下保留原决策内容供历史溯源。
- 决策者：项目负责人
- 关联：PRD v2.3.1c §4.2 / FR-B51 / FR-C10 / FR-B54；PLAN v1.4.3 Phase 0 D2

## 上下文

平台要同时满足：

1. 同一自然人在不同租户（如两个不同机构或站点）用同一邮箱注册时，**只应存在一个平台身份**；
2. 租户是机构，机构下可有多个网站，它们共享登录会话但权限要隔离；
3. 平台只回答"你是谁"，租户回答"你能做什么"；
4. 对外 `sub` 不得反推平台 `user_id`，且同一租户多站默认应得到同一个 `sub`（`subScope=tenant`）。

## 决策

采用**全局用户池 + 成员关系**：

- `user` 表全局唯一，以平台 `user_id` 为主键。跨租户同邮箱不复制 user。
- `cidTenant`：机构（租户）本体。
- `cidTenantSite`：机构下的网站，关联一个 `oauthClient`。
- `cidTenantMembership`：`(tenant_id, user_id)` 唯一，表达"属于哪个租户"，状态
  `pending/active/suspended/removed`。不存租户业务 profile（那是租户自己的事）。
- `cidSiteGrant`：`(site_id, user_id)` 唯一，降为 `oauthConsent` 的只读投影，**不放 roles/claims**。
- `cidTenantPolicy` / `cidSitePolicy`：分层策略，网站覆盖租户、租户覆盖平台；含 `silent_sso`
  与 `sub_scope`（`tenant`/`site`，默认 `tenant`）。
- `sub` 由 `pairwiseSecret` 派生；`user_id` 永不作为独立 claim 释放。

## 备选方案与否决理由

| 备选 | 否决理由 |
|---|---|
| 每租户独立 user 表 | 同一自然人跨租户产生多个身份，改密/封禁/注销的爆炸半径不一致；邮箱验证状态无法复用；与"平台统一身份"定位冲突 |
| 只用 `oauthClient` 表达租户 | 无法表达"一个机构多个网站"与机构级策略继承；权限与品牌配置会散落在 client 元数据里 |
| 在 `cidSiteGrant` 放 roles/claims | 与租户本地权限系统双写，产生越权污染风险（PRD RK-04）；平台不应成为租户的授权库 |
| 用站点级 `sso_logged_out` 抑制静默重登 | 租户域 cookie 平台读不到，平台侧标记要求租户额外调 API；改为本站退出升级 end-session（D-65） |

## 后果

**正面**

- 跨租户同邮箱只建一个 user；全局封禁与租户封禁的爆炸半径可分别控制。
- 租户/网站策略分层继承，`subScope` 可在租户级默认、站点级覆盖。
- 平台不持有租户业务 profile 与角色，边界清晰。

**成本 / 约束**

- 注册时必须把签名 `oauth_query` 带入 `user.create.after` hook 写 membership；未验证邮箱控制权前不得建立 active membership。
- 改邮箱撞到已存在邮箱时不得静默覆盖，走本人确认后合并（FR-U03）。
- 盲匹配只回命中与 `sub`，不回 PII；站点管理员不能通过平台看到邮箱（FR-B24）。
- pairwise `sub` 反查 `user_id` 只能用候选集派生比对（上限 10 人），不建映射表，避免策略切换产生陈旧映射。
- 机构层 schema 由 Better Auth migration 生成器产出，禁止手改 SQL；升级时 `check-migration` 门禁会暴露漂移。

## 验收

- FR-B51：同邮箱在第二租户注册不产生第二个 user；租户 A/B 互不可见。
- FR-B54：`subScope=tenant` 时同租户两站 `sub` 一致，`site` 时不同；token 不含 `user_id`。
- FR-C10：`tenant_admin` 看全租户，`site_admin` 只看单站；跨站/跨租户隔离由 `tenantId`/`siteId` 复合约束保证，不只靠应用层过滤。
