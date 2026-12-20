<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/brand/logos/auth/horizontal-dark.svg">
    <img src="./docs/brand/logos/auth/horizontal-light.svg" alt="Band Auth" width="240">
  </picture>
</p>

# Band Auth

官网和控制台可以共用一次登录，另一个品牌的会员则独立注册。Band Auth 让你在同一个后台管理这些站点，决定哪些应用共享账号、哪些需要隔离。

[产品介绍](https://api.band/auth/) · [与 Auth0、Amazon Cognito、Keycloak 对比](https://api.band/auth/#compare) · [接入指南](./docs/TENANT-INTEGRATION-GUIDE.md) · [MIT 许可](./LICENSE)

## 如何安排账号和登录页

| 使用场景 | 接入方式 |
| --- | --- |
| 官网登录后进入控制台 | 把两个应用放进同一用户池，共用认证域，通过 OIDC 复用登录会话。 |
| 同时运营多个独立品牌 | 为每个品牌建立独立用户池，隔离账号和会话。 |
| 账号共用，登录页各有风格 | 在应用层覆盖默认品牌，选择托管登录页、React 组件或自建表单。 |

Band Auth 运行在 Cloudflare Workers 和 D1 上，按平台、租户、用户池、应用四层组织。自托管时，由你管理部署、数据和登录渠道配置。

## 开源许可与致谢

Band Auth 采用 [MIT 许可证](./LICENSE)。感谢 [Better Auth](https://github.com/better-auth/better-auth) 的作者 Bereket Engida 和所有贡献者。我们直接使用 Better Auth 1.7.29 的认证核心，在此基础上实现多租户、用户池隔离和应用级品牌配置。也感谢 [better-auth-ui](https://github.com/daveycodez/better-auth-ui) 的维护者和贡献者，Band Auth 的部分 SDK 组件和交互实现移植自该项目。

[Better Auth 原始版权与许可声明](./THIRD_PARTY_NOTICES.md)

## 开始使用

**第一次接入或了解本项目？**
- 租户接入全流程（推荐优先阅读）：[`docs/TENANT-INTEGRATION-GUIDE.md`](docs/TENANT-INTEGRATION-GUIDE.md)（用户池选型、自定义域名/兜底地址、品牌定制、三档登录界面代码对接与排错）
- 项目概览与架构决策：[`docs/PRODUCT-OVERVIEW.md`](docs/PRODUCT-OVERVIEW.md) · [`docs/adr/ADR-004-user-pools.md`](docs/adr/ADR-004-user-pools.md) · [`docs/adr/ADR-005-sdk-ui-and-m2m.md`](docs/adr/ADR-005-sdk-ui-and-m2m.md)

## 核心能力与文档导航

- **协议、UI 与服务端接入文档**：
  - [`docs/TENANT-INTEGRATION-GUIDE.md`](docs/TENANT-INTEGRATION-GUIDE.md)：租户从 0 到 1 对接指南（托管页 / `@band-auth/react` 组件嵌入 / `@band-auth/js` 自建登录页）
  - [`docs/USER-MANAGEMENT-UI-GUIDE.md`](docs/USER-MANAGEMENT-UI-GUIDE.md)：`@band-auth/react` 认证、账户中心、组织团队与设备码授权 UI 组件全指南
  - [`docs/ADMIN-WIDGETS.md`](docs/ADMIN-WIDGETS.md)：`@band-auth/react/admin` B 端嵌入式管理微件、15 分钟 Widget Token 与三态传输隔离
  - [`docs/SERVER-SDK.md`](docs/SERVER-SDK.md)：`@band-auth/server`、D1 会话存储与 `astro` / `hono` / `pages` / `next` 薄适配器
  - [`docs/WEBHOOKS.md`](docs/WEBHOOKS.md)：Tenant Webhooks 订阅、Standard Webhooks 验签、24h 双密钥轮换与重试投递
  - [`docs/SMS-GATEWAY.md`](docs/SMS-GATEWAY.md)：用户池自定义短信网关 Webhook 对接、连通性门控与防刷配额
  - [`docs/HEADLESS-API.md`](docs/HEADLESS-API.md)：Experience API、Account API、同域反向代理与自定义登录页闭环
  - [`docs/TENANT-INTEGRATION-v1.md`](docs/TENANT-INTEGRATION-v1.md)：OIDC Core 1.0 + PKCE S256 端点、校验、Back-Channel Logout 与错误码规范
  - [`docs/SOCIAL-PROVIDERS.md`](docs/SOCIAL-PROVIDERS.md)：Google / GitHub / 微信扫码等社交登录配置
- **安全、部署与运维文档**：
  - [`docs/PRODUCTION-READINESS-RUNBOOK.md`](docs/PRODUCTION-READINESS-RUNBOOK.md)：全栈生产上线检查清单、门禁说明、排障与回滚手册
  - [`docs/SECURITY-威胁模型-v1.md`](docs/SECURITY-威胁模型-v1.md) · [`docs/DEPLOY-cloudflare.md`](docs/DEPLOY-cloudflare.md)：威胁模型与 Cloudflare / SaaS 自定义域名部署手册
  - [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)：第三方开源许可与 MIT 移植组件完整清单
  - [`tests/FR-TEST-MATRIX.md`](tests/FR-TEST-MATRIX.md)：92 条 FR 需求与验证矩阵（[`UPGRADING.md`](UPGRADING.md) 为升级指南）

## 开源 SDK 矩阵与接入示例

- **8 个 `@band-auth/*` 分层 SDK 包**：
  - [`sdks/oidc-client/`](sdks/oidc-client/README.md)（`@band-auth/oidc-client`：零依赖标准 OIDC 客户端）
  - [`sdks/js/`](sdks/js/README.md)（`@band-auth/js`：浏览器 Headless Experience / Account / Organization / Device / Widget SDK）
  - [`sdks/react/`](sdks/react/README.md)（`@band-auth/react` & `@band-auth/react/admin`：C 端与 B 端完整组件库 + `.band-auth` 样式隔离）
  - [`sdks/server/`](sdks/server/README.md)（`@band-auth/server`：OIDC 5 路由、D1/内存会话存储、M2M、Widget Token、Webhook/短信验签）
  - [`sdks/astro/`](sdks/astro/README.md)（`@band-auth/astro`）、[`sdks/hono/`](sdks/hono/README.md)（`@band-auth/hono`）、[`sdks/pages/`](sdks/pages/README.md)（`@band-auth/pages`）、[`sdks/next/`](sdks/next/README.md)（`@band-auth/next`）
- **8 个配套示例工程（[`examples/`](examples/)）**：
  - `hosted-oidc`（标准 OIDC 托管页）、`react-embedded`（同页嵌入 C 端 `session` + B 端 `widget`）、`custom-headless-ui`（完全自建登录页 + `@band-auth/hono` `authProxy()`）
  - `astro-ssr`、`astro-modal`（Astro 5 + `@band-auth/astro` + `@band-auth/web` 零 React 按需弹窗）、`hono-worker`、`pages-functions`（D1 会话存储）、`next-app`
- 接入自检：`node scripts/tenant-selfcheck.mjs --issuer <issuer>`

## 本地开发、门禁与发版校验

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm verify        # 含全量 typecheck/build、架构门禁、单测、smoke 与 check-sdk gzip 预算
corepack pnpm test:idp      # workerd + D1 全链路集成测试
corepack pnpm test:e2e      # Playwright 浏览器 E2E 测试
corepack pnpm check:sdk     # 单独校验 8 个 SDK 包 exports/sideEffects 与 gzip 体积上限
corepack pnpm release:sdk --dry-run  # SDK 发版打包预览（支持 --version / --publish）
```

修改 FR 矩阵前先改 `tests/fr-catalog.json`，再运行 `corepack pnpm gen:fr` 重新生成。矩阵禁止手写，CI 会校验两者一致。

## 部署

配置通过 Cloudflare Dashboard / Secrets 注入，仓库内不保存真实 D1 ID、私人域名或密钥。
默认优先兼容 **Cloudflare 免费档（Workers Free + D1 Free）**：`DEPLOY_WORKERS_PLAN=free`（不输出 Paid 专属 `limits.cpu_ms`）且 `PASSWORD_HASH_ALGO=pbkdf2`（Web Crypto 原生 `PBKDF2-SHA256 100k`，规避 Free 10 ms CPU 超限）。自部署用户可随时通过这两个环境变量一键切换为 `paid`（`cpu_ms=30000`）与 `scrypt`（升级过程对存量账号零迁移兼容）。
`apps/idp/wrangler.template.jsonc` 由 `scripts/render-wrangler.mjs` 渲染为本地忽略的 `wrangler.deploy.jsonc`，自定义域名、模式切换与 SaaS 配置详见 [`docs/DEPLOY-cloudflare.md`](docs/DEPLOY-cloudflare.md)。
