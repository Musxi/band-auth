# ROADMAP：租户对接与管理台分阶段交付 v1.0

## 一、文档信息

| 项 | 内容 |
|---|---|
| 版本 | v1.0 |
| 日期 | 2026-12-01 |
| 作者 | 产品（司南） |
| 状态 | 待确认 |
| 定位 | 只定「先后顺序与阶段边界」，不重复需求条目 |

**与既有文档的关系**

- 需求条目以 `docs/PRD-中央身份平台-v2.4.0.md` 为准（92 条 FR）。
- 追踪状态以 `tests/FR-TEST-MATRIX.md`（由 `tests/fr-catalog.json` 生成）为准。
- `PLAN-生产就绪与租户对接方案-v1.0.md`、`PLAN-修复与首租户切换-v1.0.md`、`PLAN-生产可用与租户一键部署-v1.5.md` 的任务清单并入本文阶段；排期口径冲突时以本文为准，任务细节仍查原文件。

## 二、目标与成功指标

**一句话目标**：biquan.li 的工程师不依赖平台方改代码就能完成登录接入；之后再把平台运营方的日常操作收进管理台。

| 指标 | 现状 | 阶段 1 目标 | 阶段 2 目标 |
|---|---|---|---|
| 外部工程师完成接入耗时（含沙箱联调） | 无文档、无 SDK，不可估算 | ≤ 4 小时 | 保持 |
| Gate-A 通过数 | 54 / 76 | 76 / 76 | 保持 |
| 运营方日常操作在管理台完成的比例 | 未测 | — | ≥ 90% |
| 租户接入所需平台侧改代码次数 | 未知 | 0 | 0 |

## 三、现状盘点（有据）

| 能力 | 现状 | 证据 |
|---|---|---|
| 平台治理端点 | 60 个，覆盖租户、站点、claim、审计、事件、升级 | `packages/governance/src/*.ts` 路由字符串 |
| 管理台 | 8 个模块，8,375 行 | `apps/admin/src/modules/`：overview / tenants / users / sessions / policies / audit / admins / upgrades |
| 接入向导 | 已存在，649 行，有真实状态机与预演检查 | `apps/admin/src/components/onboarding-wizard.tsx` |
| 站点（= OIDC client）注册 | 已实现 confidential-only、pairwise 默认、回调严格校验、back-channel、登录方式、silentSso | `packages/governance/src/endpoints.ts:2040` 起 |
| Discovery / JWKS | 已开放 | `packages/auth/src/endpoint-guard.ts:54` |
| 租户接入文档 | 已交付 `docs/TENANT-INTEGRATION-v1.md`：端点、五条硬约束、回调六项校验、back-channel 规则、错误码、自检清单 | `docs/TENANT-INTEGRATION-v1.md` |
| SDK | 已交付 `sdks/oidc-client`（框架无关）：PKCE、换票、ID Token 验签、JWKS 缓存、back-channel 校验；14 条单测通过并接入 CI | `sdks/oidc-client/test/client.test.mjs`、`.github/workflows/ci.yml` |
| 验证链 | 工作区干净，`HEAD` 与 `origin/main` 同为 `30563c4`；CI run `46686446020` 全绿 | `git status`、GitHub Checks API |
| FR 验收 | 68 已通过 / 24 待写；Gate-A 54/76（92 条不变，L01–L10 已按 biquan.li 管理员 SSO 重定义） | 矩阵统计脚本 |

**结论**：平台侧「管理能力」已完成约八成，租户交付层（接入规范、SDK、自检脚本）已补齐；剩余缺口集中在 biquan.li staging 联调与租户域名。因此顺序仍为租户对接优先、管理台完善其次，与你的判断一致。

**一处口径提醒**：22 条待写里有 10 条是 L01–L10，全部按 TLPU 业务链路编写（匿名申请、录取创号、学号登录）。首租户改为 biquan.li 后这些场景不存在，必须先重定义再看通过率，否则 Gate-A 的 76/76 在算术上不可达。

## 四、阶段 0：验证链（前置，不计入产品阶段）

| 项 | 内容 |
|---|---|
| 目标 | 让「已通过」可被外部复现，而不是只在本地容器内成立 |
| 任务（已完成） | 4 个未提交文件已提交；29 个提交已推送；CI 首跑全绿；E2E 已在 CI 中执行 |
| 退出条件 | CI 全绿并有可点开的 run 链接；回归与 smoke 数字可由他人复现 |
| 工作量 | M（取决于 CI 首跑暴露的编译错误数量） |

没有这一步，阶段 1 的验收只是在本地自测上盖章。

## 五、阶段 1：租户对接（优先）

**目标**：biquan.li 从「有 OIDC 骨架」到「staging 登录闭环」，且平台侧零业务改动。

| 编号 | 交付物 | 内容 | 验收 |
|---|---|---|---|
| 1.1 | 接入契约冻结 | discovery 地址、client 元数据（client_id、回调、scope、`subScope`、back-channel）、错误码表 | 契约文档评审通过；与 `createSite` 入参逐字段对齐 |
| 1.2 | 《租户接入规范》v1 | 四个路由（start / callback / logout / backchannel）、PKCE S256、state 与 nonce 校验、JWKS 缓存与轮换、时钟偏移、错误处理、上线自检清单 | 未参与过本项目的人按文档能写出回调处理 |
| 1.3 | SDK MVP | 框架无关的 `@band-auth/oidc-client`：授权 URL 构造、回调换票、ID Token 验签、会话封装、登出；附 Node/Express 与 Astro 示例 | 示例工程在本机跑通登录闭环 |
| 1.4 | 沙箱 | 复用 `/platform/sites/:siteId/preview-tickets` 与 `tests/e2e/reference-rp.mjs`，做成可访问的参考 RP + 自检脚本 | 沙箱可独立完成一次授权码流程 |
| 1.5 | 租户域名（可选，推荐） | `auth.<tenant>` 自定义主机名；动态 baseURL（白名单来自已登记站点）、按租户 issuer、cookie 域 `.tenant` | 浏览器全程停留在租户注册域内；issuer 与 discovery 一致 |
| 1.6 | biquan.li 联调 | 打通登录、登出、会话续期、封禁扩散、back-channel 撤销 | FR-C02–C09、C12、C14、B37b、B53 转为已通过 |
| 1.7 | L 系列重定义 | 原 L01–L10 是 TLPU 业务链路（匿名申请、录取创号、学号登录），biquan.li 不存在这些场景。按管理员 SSO 最小闭环重写：入口分离、口令与 OIDC 双模式、`BAND_AUTH_ADMIN_SUBS` 白名单、审计只记 `sub`、back-channel 撤销 | 矩阵仍为 92 条；L01–L10 逐条有新的验收口径 |

**阶段 1 内的最小管理台切片**：接入向导必须能真实创建站点并一次性展示凭据。否则 1.6 无法自助完成，租户仍要找平台方代配。

**三条来自代码的硬约束（接入文档必须写明）**

1. pairwise 站点的全部 `redirectUris` 必须共享同一 host 与端口（`packages/governance/src/policy.ts:371`）。租户必须选定唯一规范回调主机（apex 或 www），不能两个都配。
2. 只允许 confidential client，禁止 public（`endpoints.ts:2062`）。租户必须有服务端，纯前端 SPA 无法接入。
3. 授权码 + PKCE，禁用 refresh_token（C03 / B41）。租户的会话续期只能靠重新授权或短时 token，不能设计成长期离线访问。

**退出条件**

- 外部工程师按文档在 4 小时内完成 staging 登录闭环
- 五条链路（登录、登出、续期、封禁扩散、back-channel）全部通过
- Gate-A 76 / 76
- biquan.li 侧不需要平台新增任何业务代码

## 六、阶段 2：管理台完善（其次）

**前提**：阶段 1 已让租户能接入。管理台的价值从「能不能接」变成「接得快不快、管得住不住」。

| 模块 | 现状 | 待补 |
|---|---|---|
| 总览 | 有 | 关键指标口径（登录成功率、活跃租户、异常事件数） |
| 租户 | 有增删改查 | 详情聚合（站点数、用户数、最近事件）、停用影响提示 |
| 站点 | 有创建与详情 | 回调编辑、claim 编辑、secret 轮换可视化、登录方式与 silentSso |
| 用户 | 有列表与封禁 | 脱敏视图校验、租户级阻断入口、批量操作 |
| 会话 | 有列表与撤销 | 按用户聚合、撤销原因留痕 |
| 策略 | 有平台/租户/站点三级 | 冲突校验与生效预览 |
| 审计 | 有查询 | 筛选、导出、事件重投 |
| 管理员 | 有授权与撤销 | 二次验证强制、权限矩阵视图 |
| 接入向导 | 649 行已有 | 接真实 API 闭环、凭据一次性展示、discovery 一键复制、自检结果呈现 |

**体验要求（可验收）**

- 每个列表具备空态、加载态、错误态
- 高危操作（轮换 secret、封禁、停用租户）二次确认并说明影响面
- 键盘可达，命令面板可用
- 不新增设计语言，沿用现有组件与配色

**退出条件**：运营方 90% 日常操作可在管理台完成，无需直接改库或改配置。

## 七、范围外（本期不做）

- 租户自助注册门户（自助开户、自助换 secret）
- 计费与用量页面
- 设备授权（device flow）页面
- 租户侧独立管理后台（C09 等二期另评）
- 跨租户免密 SSO（与「认证页留在租户域」互斥，已接受该取舍）

以上进 Phase 3 候选池，不占用阶段 1、2 的排期。

## 八、需要拍板的三个决策

| 编号 | 决策 | 选项 | 建议 |
|---|---|---|---|
| D1 | SDK 形态 | 框架无关核心 / Next.js SDK / Workers SDK | **框架无关核心**：biquan.li 是 Astro + Node，Next.js SDK 用不上，绑框架会把后续租户挡在门外 |
| D2 | 租户域名 | `auth.<tenant>` 子域 / 中心域名 `auth.api.band` | **子域**：满足「不跳出租户注册域」，代价是失去跨租户免密 SSO |
| D3 | 多回调主机 | 单主机规范 / 放宽同域校验 | **单主机规范**：不放宽安全校验，用文档约束租户 |

## 九、风险登记册

| 编号 | 风险 | 概率 | 影响 | 等级 | 应对 |
|---|---|---|---|---|---|
| R1 | CI 首跑暴露大量类型与构建错误 | 高 | 中 | 高 | 阶段 0 预留修复窗口，不跳过、不排除文件 |
| R2 | 锁定的 Better Auth 1.7.29 不支持动态 baseURL 对象 | 中 | 高 | 高 | 1.5 开工前先验证；不支持则排入升级并跑升级回归 |
| R3 | pairwise 同域约束与租户多域名冲突 | 高 | 中 | 高 | 接入规范强制单主机；向导中前置校验并给出明确报错 |
| R4 | biquan.li 的 OIDC 代码仍未提交 | 已发生 | 高 | 高 | 先提交到独立分支，再改 |
| R5 | 自定义主机名的 apex 代理仅企业版可用 | 确定 | 中 | 中 | 统一用子域，不承诺根域 |
| R6 | 跨租户 SSO 能力丢失 | 确定 | 低 | 低 | 接入文档明示，作为已接受取舍 |

## 十、执行顺序（前五项）

1. 阶段 0（已完成）：29 个提交已推送，CI run `46686446020` 全绿
2. 1.2 接入规范初稿（不依赖代码，可与阶段 0 并行）
3. 1.1 契约冻结 + 1.3 SDK MVP
4. 1.4 沙箱 + 1.6 biquan.li staging 联调
5. 阶段 2 从「接入向导接真实 API」开始

## 十一、执行进展

| 日期 | 项 | 结果 |
|---|---|---|
| 2026-12-01 | 阶段 0 验证链 | 29 个提交已推送（`f29e0fd`），CI run `46676990591` 全绿：类型检查、构建、静态资源装配、worker dry-run、FR 门禁、guardrails、迁移 diff、回归、workerd + D1 集成、离线 smoke 全部 success |
| 2026-12-01 | 1.2 接入规范 | `docs/TENANT-INTEGRATION-v1.md` 已交付：端点、五条硬约束、回调六项校验、back-channel 校验规则、错误码、自检清单、biquan.li 配置 |
| 2026-12-01 | 1.5 前置核实 | 上游 `v1.7.29` 源码确认 `baseURL.allowedHosts` 已存在（`packages/better-auth/src/utils/url.ts`），issuer 取请求级 `ctx.context.baseURL`（`oauth-provider/src/metadata.ts:44-50`），**无需升级即可做租户域名**，R2 关闭 |
| 2026-12-01 | 1.3 SDK | 新增 `sdks/oidc-client`（**不在 pnpm workspace 内**，避免锁文件与冻结安装冲突）：授权码 + PKCE、换票、ID Token 验签（仅 RS256）、JWKS 缓存与轮换、back-channel 校验；14 条单元测试通过，已接入 CI |
| 2026-12-01 | 1.4 沙箱 | 新增 `scripts/tenant-selfcheck.mjs`：探测 discovery、端点声明、S256、是否误开 refresh_token/public client、JWKS RSA、授权跳转，可作接入前自检；参考 RP 仍用 `tests/e2e/reference-rp.mjs` |
| 2026-12-01 | 1.7 L 系列重定义 | L01–L10 全部改写为 biquan.li 管理员 SSO 口径；主责由 `TLPU` 改为 `租户`；矩阵重生成，92 条、Gate-A 76 不变 |
| 待办 | 1.1 / 1.6 | 契约表已并入接入规范；biquan.li staging 联调待部署环境 |

## 十二、验收总表

| 项 | 阶段 1 | 阶段 2 |
|---|---|---|
| CI 全绿 | 必须 | 必须 |
| Gate-A | 76/76 | 保持 |
| 外部工程师接入耗时 | ≤ 4 小时 | 保持 |
| 管理台日常操作覆盖率 | — | ≥ 90% |
| 租户侧改平台代码 | 0 次 | 0 次 |

---

本方案为产品规划参考，具体实施请结合项目安全与合规要求确认。
