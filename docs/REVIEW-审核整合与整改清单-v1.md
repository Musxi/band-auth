# 审核整合报告：Zeph Auth 平台方案 + 租户端 OIDC 接入

版本：v1（2026-11-30）

**整合来源**

| 编号 | 审核对象 | 范围 | 结论 |
|---|---|---|---|
| A | 平台方案 | `docs/PRD-中央身份平台-v2.3.md`（80 条 FR）+ `docs/PLAN-生产可用与租户一键部署-v1.md`（v1.3） | 方向正确，**v1.3 不能直接开工**：6 个阻断项、10 个设计缺口 |
| B | 租户端代码 | `biquan.li` 后台对接 Zeph Auth（OIDC）未提交改动：10 个修改文件 + `src/services/server/oidc/`、`src/pages/api/auth/oidc/`、`src/pages/api/admin/oidc/`，约 1.8k 行新增 | 架构清晰、安全意识不错，但**不能直接提交**：4 个高危（含 1 个已复现开放重定向）、6 个中危、若干健壮性问题 |

---

## 0. 整合结论：三个共同根因

两份审核对象不同，但问题指向同一组根因：

1. **平台边界只写在文档里，没有固化成 SDK/中间件**
   平台说"你负责身份、租户负责授权"，但租户端要靠手写 OIDC 对接代码。于是每个租户都会重复踩 B 审核里的坑：state 未绑定浏览器（B-5）、redirect_uri 靠请求头推导（B-6）、口令通道无限流（B-7）、JWKS 刷新放大（B-9）、会话吊销不彻底（B-4）。**这直接支撑 A-S4：SDK/中间件应进 P0，而不是改口径。**

2. **"配置生效链路"没有单一真相源**
   平台侧有草稿 / 已保存配置 / 环境变量三份状态，守卫看草稿、预演看已保存+env、落盘又清洗一次（A-S1、A-S3、B-2、B-3）；租户侧 start 与 callback 各自推导 redirect_uri（B-6）。凡是"多份状态 + 多处推导"，必然出现体检对象与生效对象不一致。

3. **工程基线为零，放大一切**
   无 git / CI / staging / 自动化测试（A-S5、B-提交前）。已复现的开放重定向没有回归用例，等于修完还会再犯。

**总判断**：平台方案先出 v1.4 + PRD v2.3.1 再开工；租户端先修 4 个高危再提交。两件事可以并行，但 P0-08（SDK 决策）会决定租户端是否还需要继续手写。

---

## 1. P0 阻断项（10 条）

| # | 来源 | 问题 | 后果 | 修复 |
|---|---|---|---|---|
| P0-01 | A-S1 | 登录页与 IdP 域关系未定义：`/login` 重定向到 `AUTH_UI_ORIGIN/login`，Dashboard 填同域 → 302 死循环；填跨域 → Better Auth 默认 `SameSite=Lax` 写不进 cookie。mba13 用 curl 直测未暴露 | 用户无法登录 | 登录/同意/账号页由 IdP Worker 用 **Workers Static Assets 同域托管**，删掉 `AUTH_UI_ORIGIN` 重定向（Auth0/Keycloak/Cognito 同做法） |
| P0-02 | B-1 | `sanitizeReturnTo` 只拦 `\n\r\\`，未拦 `\t`；WHATWG URL 解析删 Tab，`/\t/evil.com` → `https://evil.com/`。**已复现**，`logout`/`silent`/`start` 均无需登录即可触发 | 开放重定向，可直接钓鱼 | 白名单正则 `^\/(?![\/\\])[\x21-\x7E]*$` + `new URL()` 二次校验 origin；把绕过用例写成回归测试 |
| P0-03 | A-S2 | `/oauth2/create-client` 等只挂 `sessionMiddleware`，任何注册用户可建 client；叠加 `public-client-prelogin` 登录前返回 client_name/logo | 任何人可建名为"TLPU"的 client 做品牌钓鱼 | 生产关闭用户自助 create-client；租户创建走平台审核或域名验证 |
| P0-04 | A-S3 | §3.2 "官方 API 缺口"写错：1.7.29 `update-client` 不含 `enable_end_session`/`skip_consent`，`create-client` 不含 `subject_type`，端点名也不是 `admin-update-client` | 三个关键字段必须平台服务直写，计划低估工作量 | 修正文档口径，列明三字段直写 + schema diff 回归 |
| P0-05 | B-2 | 预演 ticket 未绑定预演时配置：预演用已保存配置+env，切换守卫却体检前端草稿 | 先预演 A 配置，草稿改 B 后切换 → B 从未验证即生效；env 覆盖时体检错对象，可能锁死 | `createPreviewTicket` 记录 `{issuer, clientId, redirectUri}`，守卫按 env 合并后的**实际生效配置**比对 |
| P0-06 | B-3 | 守卫校验未清洗草稿，`mergeWithDefaults` 落盘时再清洗：`allowedSubjects` 传字符串会被 `includes` 子串匹配放行，落盘清空成 `[]`；sub 超长/超量截断前后不一致 | 守卫通过但 OIDC 下谁都进不去 | 导出 `sanitizeExternalAuth`，先用清洗后的 `nextAuth` 过守卫 |
| P0-07 | B-4 | `revoke-all` 只清 Bearer 的 Map，OIDC 会话在 `oidc/store.ts` 另一个 Map | 被盗 cookie 可用到 TTL 结束，"吊销全部会话"语义失效 | 加 `clearAllOidcSessions()`，revoke-all 与切换认证模式时一起调用 |
| P0-08 | A-S4 | "无需后端改造"不成立：租户站仍要实现回调、换 token、JWKS 验签、建本站 session | 小白租户无法真正接入 | **待决策**：SDK/中间件（Next.js + Workers）进 P0，或把口径改成"接入**配置**一键化" |
| P0-09 | A-S5 | 工程基线为零：无 git / GitHub 仓库 / CI / Renovate / staging；升级机制四件套未进任务表；Cloudflare 环境搭建没列任务，但 Phase 0 退出条件要求 staging 可用 | 无备份持续写代码；升级无法回归 | `git init` → 私有仓库 `zeph-auth` → push → CI/Renovate → Cloudflare staging |
| P0-10 | A-S6 | 文档自相矛盾：§9 "还需要确认的三件事"全是已拍板项；§1.2、Phase 0 交付、D1 任务仍写"拍板身份模型" | 执行者按过期信息开工 | PLAN v1.4 统一改为"已定全局用户池，落 schema + 写 ADR" |

---

## 2. P1 设计缺口（16 条）

### 2.1 平台身份与授权模型（A-M1~M10）

| # | 问题 | 建议 |
|---|---|---|
| M1 | `select_account` 未配置时返回 `unsupported_prompt_select_account`（源码 8773 行），FR-B52/C12 依赖它 | 配 `selectAccount.page` |
| M2 | "退出本站抑制标记"存哪没定义：租户域 cookie 平台读不到，存平台侧又要租户后端调 API | `silentSso=on` 的站，本站登出统一升级为 end-session（只 back-channel 本租户），砍掉抑制标记 |
| M3 | 单方面定"每站不同 sub"，与 Auth0 Organizations 的 org 级 pairwise 不一致，且租户跨站关联只能靠平台内部 user_id（与"界面不展示 user_id"矛盾） | **待决策**：做成租户级选项 `subScope=tenant\|site`，建议默认 `tenant` |
| M4 | 新增"tenant API key + connect-links"第五种凭据，与 PRD 四通道、FR-C09（`client_id`+secret+`actor_sub`）冲突 | 二选一，倾向复用 `client_secret` |
| M5 | `cidSiteGrant.roles/claims`、`membership.profileJson` 把租户业务字段塞进平台，违反"授权归租户"；grant 与 `oauthConsent` 重叠 | grant 降为 consent 的只读投影，去掉 roles/profile |
| M6 | 全局池下"注册时写 membership"无实现落点：sign-up 是全局端点，不带 client 上下文 | 注册请求携带签名 `oauth_query`，`user.create.after` 写 membership |
| M7 | 改邮箱撞到已存在邮箱时必须走合并，FR-U03 没写 | 补规则 |
| M8 | 阶段冲突：PRD §7.11 把 U01/U02 放阶段 3，计划把全部页面塞 Phase 1 | Phase 1 只做 MFA 前必需页，其余后移 |
| M9 | Tenant 首次 bootstrap 没写（接入前租户没有任何凭据，鸡生蛋） | 首个租户由平台 Super Admin 创建并指定 tenant_admin |
| M10 | 工期按 2 全栈 + 1 兼职安全估 16 周 | 若实际是单人，需重估 |

### 2.2 租户端接入安全（B-5~B-10）

| # | 问题 | 建议 |
|---|---|---|
| B-5 | state 没和浏览器绑定，pending 只在服务端内存；拿到别人的 `callback?code&state` 就能在自己浏览器登录（login CSRF / 会话植入） | 参考 Auth.js：start 下发 httpOnly 临时 cookie `bql_oidc_tx`（`SameSite=Lax`、`Path=/api/auth/oidc`），callback 比对 |
| B-6 | 信任 `X-Forwarded-Host/Proto` 推导 redirect_uri（未配 trust proxy），且 start/callback 各推导一次 | 生产强制 `ZEPH_OIDC_REDIRECT_URI` 或 `astro.config.site`；pending 保存 redirectUri，换 token 直接复用 |
| B-7 | OIDC 模式下口令通道仍完全可用且无限流，6 位口令可暴力尝试 | 按 IP 失败限流；OIDC 模式口令登录写审计；**待决策**：是否仅 `BQL_AUTH_FORCE_MODE` 开放口令入口 |
| B-8 | cookie 鉴权带来 CSRF 面：同站子域挡不住；GET `/logout` 可被跨站触发 | 写请求校验 `Origin`/`Sec-Fetch-Site`；logout 只保留 POST |
| B-9 | back-channel 无鉴权，陌生 `kid` 可放大 JWKS 请求 | 强制刷新加冷却（参考 jose `cooldownDuration`，30 秒 1 次） |
| B-10 | SSRF 防护不完整：不拦 IPv6 私网/映射地址、不做 DNS 解析、`fetch` 默认跟随 302、discovery 返回的 `jwks_uri`/`token_endpoint` 不校验 | `redirect:'manual'`；各端点与 issuer 同源校验；补 IPv6 规则 |

---

## 3. P2 健壮性与轻微问题

**平台方案轻微项**

- React Email "数百 KB / OOM"是未核实断言；Better Auth 邮件回调只给 `{user,url,token}`，可换 eta/MJML 降低 React 耦合。
- 威胁模型里"bootstrap 滥用"是自托管遗留词，应换成 create-client 滥用、品牌钓鱼、向导链接重放。
- "多区域/多实例预案"对 Workers+D1 不适用，改为 Cloudflare 状态依赖 + 降级策略 + 恢复演练。

**租户端健壮性**

- callback 在校验 state 前先回显 `error_description` → 登录页可被显示任意文字；无效 state 时固定文案。
- JWT 未校验 `kty` 与 `alg` 对应；无 `alg` 的 JWK 被索引成 `alg:`，永远匹配不上。
- ID token 的 `alg` 未与 discovery 的 `id_token_signing_alg_values_supported` 求交集。
- back-channel 未检查 logout token 不应带 `nonce`（规范项）。
- token 端点只支持 `client_secret_post`，建议按 discovery 自动选 `client_secret_basic`。
- 续期计时器：TTL < 90 秒时每 5 秒跳转；未保存草稿会丢 → 跳转前存 `sessionStorage`。
- ticket `requestedBy` 注释说绑定但没校验；`markPreviewVerified` 不检查状态，`failed` 可改回 `verified`。
- `BQL_AUTH_FORCE_MODE` 下 UI 显示模式与守卫判断不一致。
- 会话/ticket 都在进程内存，多实例或重启会丢（注释已说明，可接受）。

---

## 4. 待用户决策（3 项）

| # | 决策 | 建议 | 影响 |
|---|---|---|---|
| D1 | P0-08：SDK 进 P0 还是改口径 | **SDK 进 P0**。B 审核证明手写 OIDC 对接必然出错，且平台端 10 个设计缺口里有多个（B-5/B-6/B-9）只能靠 SDK 统一消除 | 决定 PLAN v1.4 的 P0 范围和工期 |
| D2 | M3：`subScope` 默认值 | **默认 `tenant`**，保留 `site` 选项给有跨站隔离需求的租户 | 影响 pairwise 派生、跨站 SSO、用户 ID 展示策略 |
| D3 | B-7：OIDC 模式下口令通道 | **仅 `BQL_AUTH_FORCE_MODE` 开放**，常态关闭 + 审计 | 影响租户端后台登录方式和逃生口 |

---

## 5. 整改顺序（三批次）

**批次 0：提交前 / 开工前（立即）**

1. 租户端修 P0-02、P0-05、P0-06、P0-07（4 个高危），补 `sanitizeReturnTo` / JWT 验签 / transition 守卫单测。
2. `.workbuddy/` 加入 `.gitignore`（含本机路径与 PAT 克隆私有库的做法，不应进仓库）。
3. 平台侧确认 P0-01 同域托管方案（`AUTH_UI_ORIGIN` 处理）；P0-03 关闭用户自助 create-client。
4. 建 git 仓库 + CI + staging（P0-09）；修正 PRD §3.2 事实与计划 §9 过期确认项（P0-04、P0-10）。

**批次 1：定方案（D1~D3 表态后）**

5. 出 PLAN v1.4 与 PRD v2.3.1；M1~M10 全部落到待办。
6. 按 D1 结果决定 SDK 是否进 P0；若进，先做 Next.js + Workers 两个中间件骨架。
7. 租户端 B-5~B-8 与批次 0 一起收口（state cookie、redirect_uri 固定、限流、CSRF）。

**批次 2：开发期**

8. B-9/B-10 与 P2 健壮性项；平台 M6/M7/M9 的实现落点。
9. 生产验收门槛补入"开放重定向回归"与"吊销会话覆盖 OIDC"两项检查。

---

## 6. 文档修订映射

| 目标文档 | 需修订内容 |
|---|---|
| `PLAN-生产可用与租户一键部署-v1.md` → v1.4 | S1 同域托管；S2 关闭自助 client；S3 三字段直写；S4 SDK 决策；S5 工程基线任务；S6 删除过期确认项；M1~M10 全部落任务；工期重估 |
| `PRD-中央身份平台-v2.3.md` → v2.3.1 | §3.2 官方 API 能力更正；FR-B52 补 `selectAccount.page`；新增"禁用用户端 client 管理端点"FR；FR-U03 补改邮箱冲突合并；`subScope` 决策；grant 降为只读投影 |
| 租户端 `biquan.li` | P0-02/05/06/07 代码修复 + 单测；`.gitignore` 加 `.workbuddy/`；B-5~B-8 同批修复 |

---

## 参考实现

- **Auth.js** `packages/core/src/lib/actions/callback/oauth/checks.ts`：state/PKCE/nonce 放 httpOnly 临时 cookie（对应 B-5）。
- **panva/jose** `createRemoteJWKSet`：JWKS `cooldownDuration`（对应 B-9）。
- **panva/openid-client**：按 discovery 自动选 client 认证方式并校验 alg 白名单（对应 B-10 低优先级项）。
- **HackTricks Open Redirect**：WHATWG URL 解析器删除 Tab/换行的已知行为（对应 P0-02）。
- **Auth0 Organizations / Keycloak Organizations / ZITADEL**：org 级 pairwise 与全局用户池对照（对应 M3）。
