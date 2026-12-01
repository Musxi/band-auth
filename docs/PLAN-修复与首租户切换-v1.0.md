# 修复与首租户切换计划 v1.0

> 日期：2026-12-01
> 触发：代码审查结论「不可生产、不可对外对接」+ 用户决定「第一个租户改为 biquan.li」
> 关联：`docs/PRD-中央身份平台-v2.4.0.md`、`docs/PLAN-平台化完善-v1.6.md`、`tests/FR-TEST-MATRIX.md`
> 本计划批准后，PRD 中「TLPU 为第一个业务租户」的表述由本计划取代；TLPU 保留为后续租户候选。

---

## 一、目标与判定标准

**平台目标**：把当前「代码基本完成、验证链缺失」的状态推进到可对外提供 OIDC 服务。

**租户目标**：第一个业务租户从 TLPU 改为 **biquan.li（币圈里）**，完成管理员 SSO 的生产对接。

**完成判定**（四条全满足才算「修复好了」）：

1. GitHub Actions 全绿，且 P1–P6 代码有可追溯的 CI run。
2. Gate-A 76 条全部通过（当前 54/76）。
3. biquan.li 在 staging 完成「登录 → 回调 → 本站会话 → 登出 → back-channel 撤销」闭环。
4. 生产灰度 1 名管理员验证通过，回滚预案可用。

---

## 二、基线事实（2026-12-01 审查结论）

| 项 | 事实 |
|---|---|
| 本地与远程 | 本地领先 `origin/main` 27 个提交；P6 另有 6294 行已暂存未提交 |
| CI | 最近成功 run 是 11-30 的文档提交 `5b50d1e`；P1–P6 从未经过远程 CI |
| FR 进度 | 92 条：68 已通过 / 24 待写；Gate-A 54/76，Gate-B 14/16 |
| 未通过 Gate-A | `B53`（SDK）、`B37b`（首租户联调）、`C02–C09`、`C12`、`C14`、`L01–L10` |
| 租户侧现状 | biquan.li 已有 OIDC 骨架（9 个服务文件 + 7 个 API 路由），**全部未提交** |
| 平台耦合 | 平台按设计不承载任何租户业务逻辑；审查发现一处漂移：`user.additionalFields.department`（院校院系字段），列入阶段 1 清理 |
| 本地验证能力 | npm registry 不可达、Docker 远端不可达，无法在本机复现测试 |

### 2.1 对接面（设计边界，不可突破）

平台与租户之间只有三类接口，租户业务逻辑一律留在租户侧：

| 接口 | 用途 | 谁来调用 |
|---|---|---|
| OIDC 协议端点 | `discovery`、`jwks`、`authorize`、`token`、`userinfo`、`introspect`、`revoke`、`end-session` | 租户服务端（如 biquan.li 的 `/api/auth/oidc/*`） |
| 治理 API `/platform/*` | 租户/站点/client 注册、策略配置、用户生命周期、审计查询 | 平台管理员后台；租户管理员只读自己租户范围 |
| 事件回调 | back-channel logout、封禁/删除/会话撤销通知 | 平台 POST 到租户登记的 `backchannel_logout_uri` |

**平台不应出现的**：任何行业或业务名词、租户业务字段（院系、学号、会员等级）、租户权限点、租户业务邮件文案。租户需要额外属性时，走 `/platform/*` 的 `claimPolicy`（按 client 释放 claims），不往 `user` 表加字段。

**biquan.li 侧负责**：本站会话与续期、管理端 RBAC、租户自己的业务数据、页面与交互。平台只知道 `sub`、`sid` 与最小 profile。

---

## 三、阶段 0：先补验证链（最高优先）

**目的**：让「已通过」从自测结论变成可复现的 CI 证据。这是所有后续阶段的前提。

| # | 任务 | 产出 |
|---|---|---|
| 0.1 | 审阅并提交 P6 暂存改动（建议拆 3 个提交：升级控制面、OIDC 一致性测试、演练与文档） | 工作区干净 |
| 0.2 | 推送全部本地提交到 GitHub `main` | 远程与本地同 SHA |
| 0.3 | 修复 CI 首次运行暴露的 typecheck / build / assemble / bundle 问题 | CI 全绿 |
| 0.4 | 为 E2E 增加独立 job（Playwright + 容器），允许 `workflow_dispatch` 手动触发 | E2E 可复现 |
| 0.5 | 把 `tests/PLATFORM-TEST-CASES.md` 的 TC 编号回填到 FR 矩阵证据列 | 覆盖关系可机器校验 |

**退出条件**：CI 全绿并有 run 链接；矩阵证据列可直接定位到测试函数。

**风险**：代码从未在 CI 跑过，0.3 可能暴露较多类型错误；此项不设「快速通过」捷径，必须真实修复。

---

## 四、阶段 1：平台安全修复与边界清理（7 项）

| # | 问题 | 修复方案 | 验收 |
|---|---|---|---|
| 1.1 | 发信无超时（`packages/mailer/src/index.ts` 417–460） | Resend `fetch` 加 `AbortSignal.timeout(5000)`；超时按 fail-closed 落审计 | 新增用例：模拟挂起 5s 后抛错并写审计 |
| 1.2 | 5xx 回显内部 message（`apps/idp/src/index.ts` 366–367） | 5xx 统一固定文案；原始 message 只进审计日志 | 用例：注入 D1 异常，响应体不含表名/SQL |
| 1.3 | 升级 OIDC 未校验 `aud`、仓库非强制（`upgrade-endpoints.ts` 478、1584） | 新增 `UPGRADE_OIDC_AUDIENCE` 并强制校验；`UPGRADE_GITHUB_REPO` 缺失时启动即拒绝升级端点 | 用例：错 aud 401；未配 repo 时 sync 403 |
| 1.4 | 灰度无观察窗口（`upgrade-release.yml` 107–126） | 10% 后等待观察期并检查错误率/延迟，再放量；失败自动回滚 | 演练：注入 5xx 阈值超限触发回滚 |
| 1.5 | JWKS 无缓存 | 按 `kid` 缓存 5 分钟（Workers 内存） | 用例：连续两次同步只拉一次 JWKS |
| 1.6 | jti 防重放只扫 100 条 | 新增 `cidUpgradeJti` 表 + 唯一索引，按 jti 判重 | 用例：第 101 次重放仍 409 |
| 1.7 | 平台用户表带院校业务字段（`department`：`packages/auth/src/index.ts` 1078 声明、862 输出；`feature-registry.ts` 463 登记） | 停止读写该字段并从 `additionalFields` 移除；SQLite 删列需重建表，本阶段保留物理列并标 deprecated，避免破坏性 DDL；租户业务属性改走 `claimPolicy` | 用例：session 与 UserInfo 不含 `department`；`check-migration` 通过 |

**退出条件**：以上 7 项均有回归用例并通过，CI 绿。

---

## 五、阶段 2：首租户切换（TLPU → biquan.li）

**结论**：平台代码零改动，只改文档、矩阵与联调口径。

### 5.1 文档变更

| 文件 | 变更 |
|---|---|
| `docs/PRD-中央身份平台-v2.4.0.md` → v2.5.0 | 「第一个业务租户」改为 biquan.li；TLPU 移入「后续租户候选」附录 |
| `docs/PLAN-平台化完善-v1.6.md` | Wave 5 改为「biquan.li 联调」 |
| `docs/CHECKLIST-生产验收-v1.md` | L 系列验收改为 biquan.li 场景 |
| `docs/PRODUCT-OVERVIEW.md` | 首租户、示例配置、能力地图同步 |
| `docs/adr/ADR-001-global-user-pool.md` | 示例租户改为 biquan.li，架构结论不变 |

### 5.2 L 系列 FR 重定义（biquan.li 管理员 SSO 最小闭环）

TLPU 的「匿名申请 / 录取创号 / 学号登录」在 biquan.li 不存在，L01–L10 按下列场景重写：

| FR | 新场景 |
|---|---|
| L01 | 管理员入口分离：`/admin` 未登录跳 OIDC start；公开页面不受影响 |
| L02 | 双认证共存：口令模式与 OIDC 模式可切换；OIDC 模式下口令端点 403（对应 C14） |
| L03 | 匿名访问不受影响：公开页面无登录要求，登录失败不阻断浏览 |
| L04 | 管理员身份映射：`ZEPH_ADMIN_SUBS` 白名单 → 本站 admin；非白名单登录后无管理权限 |
| L05 | 已登录操作写 `sub`：审计与操作日志只记 `sub`，不记邮箱 |
| L06 | 不产生第二套密码：OIDC 用户不写本地密码；口令只用于 bootstrap 与应急 |
| L07 | 业务库禁存身份秘密：只存 `sub` / `sid` / 会话标识，不存 token 与密码哈希 |
| L08 | back-channel 端点：验签 + jti 去重 + 撤销本站会话 |
| L09 | 本站权限不受 IdP 影响：管理端 RBAC 仍由本站判定，平台只提供身份 |
| L10 | 业务密钥隔离：biquan.li 的 `GEMINI_API_KEY` / `CRON_SECRET` 与平台 `RESEND_API_KEY` / `PAIRWISE_SECRET` 分离 |

`B37b`（多标识符联调）改为：管理员使用「邮箱 + Google/GitHub」多标识符登录同一账号，`sub` 稳定不变。

**退出条件**：全项目不再出现「TLPU 是第一个租户」；矩阵仍为 92 条且 `check-fr-catalog` 通过；`sub` 相关历史文档标注「TLPU 示例已归档」。

---

## 六、阶段 3：biquan.li 租户侧修复

**前置**：biquan.li 的 OIDC 代码全部未提交，先独立分支提交，避免与业务改动混在一起。

| # | 任务 | 说明 |
|---|---|---|
| 3.1 | 独立提交 OIDC 骨架 | `src/services/server/oidc/*`、`src/pages/api/auth/oidc/*`、`src/pages/api/admin/oidc/*` |
| 3.2 | 按威胁模型 B-1–B-14 逐项核对 | 重点：`returnTo` Tab/换行绕过、SSRF（discovery/JWKS/back-channel 出站）、state 与浏览器绑定（B-5）、`redirect_uri` 固定（B-6）、logout token 禁 `nonce`（B-12） |
| 3.3 | 会话存储策略 | 当前为进程内存（单实例）。改为可配置：默认内存；提供 Redis 适配接口，供多实例部署切换 |
| 3.4 | 容量上限行为 | `MAX_PENDING=500` / `MAX_SESSIONS=2000` 达到上限时必须拒绝新请求并返回明确错误，不得静默覆盖 |
| 3.5 | 补齐 C 系列验收 | C02/C03/C04/C07/C08/C14 在 biquan.li 侧用 Vitest + Playwright 覆盖 |
| 3.6 | 管理端错误提示 | 授权失败固定文案，不回显 `error_description`（B-11） |

**退出条件**：本地起 IdP（8787）+ biquan.li（3000），完成管理员登录、登出、back-channel 撤销、会话过期静默续期四条链路。

---

## 七、阶段 4：部署与联调

| # | 任务 | 说明 |
|---|---|---|
| 4.1 | 平台 staging 部署 | Cloudflare Workers Paid + D1；`auth.staging.api.band` 或临时域名 |
| 4.2 | biquan.li staging 部署 | Node/Express 单实例；HTTPS 回调域名 |
| 4.3 | 平台创建租户 | tenant=`biquan.li`；site=`https://biquan.li`；client 回调 `https://biquan.li/api/auth/oidc/callback`；`subScope=tenant` |
| 4.4 | 配置登录方式 | 管理员：邮箱密码 + Google/GitHub；其他 provider 默认关 |
| 4.5 | 端到端验收 | 管理员 SSO、匿名浏览、封禁扩散、登出、会话续期、back-channel |
| 4.6 | 安全回归 | B-1/B-10、开放重定向、SSRF、state 重放 |
| 4.7 | 生产灰度 | 先 1 名管理员，观察错误率与登录成功率，再放量 |

**退出条件**：`CHECKLIST` Gate-A 全绿；biquan.li 生产管理员登录成功且有审计记录。

---

## 八、关键决策与默认假设

以下为默认方案，执行时按此推进；如需调整，在阶段启动前书面变更。

| 项 | 默认方案 | 理由 |
|---|---|---|
| biquan.li 部署形态 | **单实例 Node/Express**（`server.ts` + `@astrojs/node`） | 现有代码即此形态；内存会话成立 |
| 首期登录范围 | **只做管理员 SSO**，普通用户登录作为二期 | biquan.li 当前无普通用户体系，最小闭环风险最低 |
| 平台运行计划 | **Workers Paid** | scrypt 实测 51ms，Free 10ms 必超 |
| 平台域名 | `https://auth.api.band` | 与现有 issuer 配置一致 |
| 管理员识别 | `ZEPH_ADMIN_SUBS` 白名单存 pairwise `sub` | 平台不释放 email，租户不能按邮箱判权 |
| 会话 TTL | 本站 15 分钟（`BQL_ADMIN_SESSION_TTL_MINUTES=15`），交互续期 | 对应 C04，长表单用本地草稿 |

---

## 九、风险与回滚

| 风险 | 影响 | 处置 |
|---|---|---|
| CI 首次运行暴露大量类型错误 | 阶段 0 延长 | 不跳过、不排除文件；按错误类型分批修 |
| `PAIRWISE_SECRET` 变更 | 所有 `sub` 失效，管理员白名单全部失效 | 密钥固定并写入部署手册；变更需重新登记 `ZEPH_ADMIN_SUBS` |
| 内存会话 + 多实例 | 登录随机失效 | 扩容前必须启用 Redis 适配；部署文档标注「单实例」限制 |
| 灰度对单实例租户无意义 | 租户侧无法按比例放量 | 平台侧灰度；租户侧用「白名单管理员」代替灰度 |
| 先迁移后部署的时间窗 | 旧代码遇新 schema 报错 | 迁移只做增量（加列/加表），禁止重命名与删列；回滚用 D1 书签 |
| biquan.li OIDC 代码与业务改动冲突 | 提交混乱 | 3.1 单独分支提交，先合并 OIDC 再动业务 |

**回滚**：Worker 用 `wrangler rollback`；D1 用 Time Travel 书签；biquan.li 用上一版本 Node 进程与 `.env` 回退。

---

## 十、执行看板（任务 → 交付物 → 验收证据）

### 批次 A：让「已通过」可复现

| # | 做什么 | 交付物 | 验收证据 |
|---|---|---|---|
| A1 | P6 暂存改动拆 3 组提交 | 干净工作区 | `git log` 三组提交 |
| A2 | 推送全部本地提交 | 远程与本地同 SHA | `git rev-parse` 一致 |
| A3 | 修 CI 首次暴露的 typecheck/build 错误 | CI 绿 | Actions run 链接 |
| A4 | E2E 增加独立 job | 可手动触发的 workflow | 一次成功的 run |
| A5 | 把 TC 编号回填矩阵证据列 | 覆盖关系可机器校验 | `check-fr-catalog` 通过 |

**批次结果**：任何人 clone 后能复现「已通过」，不再依赖容器内自测。

### 批次 B：平台安全与边界

| # | 做什么 | 交付物 | 验收证据 |
|---|---|---|---|
| B1 | 发信加 5 秒超时 | 超时 fail-closed + 审计 | 挂起 5s 用例 |
| B2 | 5xx 错误脱敏 | 固定文案 | 注入 D1 异常，响应不含表名 |
| B3 | 升级 OIDC 校验 `aud` + 强制仓库 | 启动即校验 | 错 aud 401、未配仓库 403 |
| B4 | 灰度加观察窗口 | 等待 + 错误率门禁 | 演练触发自动回滚 |
| B5 | JWKS 按 `kid` 缓存 5 分钟 | 缓存层 | 连续两次同步只拉一次 |
| B6 | jti 独立表 + 唯一索引 | 新表与迁移 | 第 101 次重放仍 409 |
| B7 | 移除 `department` 用户字段 | 不再声明、不再输出 | session 与 UserInfo 均无该字段 |

**批次结果**：平台没有可被利用的已知缺口，也没有任何租户业务字段。

### 批次 C：租户口径切换

| # | 做什么 | 交付物 | 验收证据 |
|---|---|---|---|
| C1 | PRD 升级 v2.5.0 | 首租户 biquan.li | 全文检索无「TLPU 是第一租户」 |
| C2 | L01–L10 按管理员 SSO 重定义 | 10 条新场景 | 矩阵仍 92 条、校验通过 |
| C3 | PLAN/CHECKLIST/概览/ADR 同步 | 5 份文档一致 | 交叉检索 |
| C4 | B37b 改多标识符联调 | 邮箱 + 社交同一 `sub` | 矩阵更新 |

**批次结果**：说「第一个租户」时，指的就是 biquan.li。

### 批次 D：租户侧加固

| # | 做什么 | 交付物 | 验收证据 |
|---|---|---|---|
| D1 | biquan.li OIDC 代码独立提交 | 独立分支与 commit | `git log` |
| D2 | B-1–B-14 逐项核对修复 | 14 项处置记录 | 逐项测试或代码位置 |
| D3 | 会话存储可配置 | 内存默认 + Redis 适配接口 | 单测 |
| D4 | 容量上限拒绝而非覆盖 | 明确错误码 | 压测脚本 |
| D5 | C 系列验收补齐 | 6 条用例 | 测试通过 |
| D6 | 授权失败文案固定 | 不回显 `error_description` | 用例 |

**批次结果**：biquan.li 能独立完成登录闭环，不需要平台为它改一行代码。

### 批次 E：上线与联调

| # | 做什么 | 交付物 | 验收证据 |
|---|---|---|---|
| E1 | 平台 staging 部署 | 可访问的 staging 域名 | smoke 27/27 |
| E2 | biquan.li staging 部署 | HTTPS 回调可用 | 探活 |
| E3 | 创建租户/站点/client | tenant、site、client 三条记录 | 后台截图 + 审计 |
| E4 | 五条链路验收 | 登录/登出/续期/封禁/back-channel | E2E 报告 |
| E5 | 安全回归 | B-1/B-10 用例 | 测试通过 |
| E6 | 生产灰度 | 1 名管理员登录成功 | 登录审计 |

**批次结果**：biquan.li 生产管理员用 Zeph Auth 登录成功。

---

## 十一、总验收清单

- [ ] CI 全绿，P1–P6 有 run 链接
- [ ] Gate-A 76/76
- [ ] 1.1–1.7 七项修复有回归用例
- [ ] 文档完成 TLPU → biquan.li 切换，矩阵 92 条且校验通过
- [ ] biquan.li OIDC 代码已提交，B-1–B-14 核对完成
- [ ] staging 端到端五条链路通过
- [ ] 生产 1 名管理员灰度通过，回滚演练完成
- [ ] `CHECKLIST` 全部勾选并留证
