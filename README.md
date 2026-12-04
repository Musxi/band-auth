# Band Auth (`@idp/*`)

部署在 Cloudflare Workers + D1 上的多租户身份平台：**平台 → 租户 → 用户池 → 应用**四层隔离架构（Better Auth `1.7.29`，零 fork 核心）。

**第一次接入或了解本项目？**
- 租户接入全流程（推荐优先阅读）：[`docs/TENANT-INTEGRATION-GUIDE.md`](docs/TENANT-INTEGRATION-GUIDE.md)（用户池选型、自定义域名/兜底地址、品牌定制、三档登录界面代码对接与排错）
- 项目概览与架构边界：[`docs/PRODUCT-OVERVIEW.md`](docs/PRODUCT-OVERVIEW.md) · [`docs/adr/ADR-004-user-pools.md`](docs/adr/ADR-004-user-pools.md)

## 核心能力与文档导航

- **协议与接入文档**：
  - [`docs/TENANT-INTEGRATION-GUIDE.md`](docs/TENANT-INTEGRATION-GUIDE.md)：租户从 0 到 1 对接指南（托管页 / `@idp/react` 组件嵌入 / `@idp/js` 自建登录页）
  - [`docs/TENANT-INTEGRATION-v1.md`](docs/TENANT-INTEGRATION-v1.md)：OIDC Core 1.0 + PKCE S256 端点、校验、Back-Channel Logout 与错误码规范
  - [`docs/HEADLESS-API.md`](docs/HEADLESS-API.md)：Experience API、Account API、同域反向代理与自定义登录页闭环
  - [`docs/SOCIAL-PROVIDERS.md`](docs/SOCIAL-PROVIDERS.md)：Google / GitHub / 微信扫码等社交登录配置
  - [`docs/SECURITY-威胁模型-v1.md`](docs/SECURITY-威胁模型-v1.md) · [`docs/DEPLOY-cloudflare.md`](docs/DEPLOY-cloudflare.md)：威胁模型与 Cloudflare / SaaS 自定义域名部署手册
  - [`tests/FR-TEST-MATRIX.md`](tests/FR-TEST-MATRIX.md)：92 条 FR 需求与验证矩阵（`UPGRADING.md` 为升级指南）
- **租户 SDK 与接入示例**：
  - [`sdks/oidc-client/`](sdks/oidc-client/README.md)（`@idp/oidc-client`：零依赖服务端 OIDC 客户端）
  - [`sdks/js/`](sdks/js/README.md)（`@idp/js`：浏览器 Headless Experience + Account API 客户端）
  - [`sdks/react/`](sdks/react/README.md)（`@idp/react`：`<IdpAuthProvider>`、`<SignIn />`、`<SignUp />`、`<UserButton />`、`<UserProfile />`）
  - [`examples/`](examples/)：`hosted-oidc`（托管页）、`react-embedded`（组件嵌入）、`custom-headless-ui`（完全自建登录页 + Hono 反向代理）
  - 接入自检：`node scripts/tenant-selfcheck.mjs --issuer <issuer>`

## 本地开发与校验

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm verify
corepack pnpm test:idp
```

修改 FR 矩阵前先改 `tests/fr-catalog.json`，再运行 `corepack pnpm gen:fr` 重新生成。矩阵禁止手写，CI 会校验两者一致。

## 部署

配置通过 Cloudflare Dashboard / Secrets 注入，仓库内不保存真实 D1 ID、私人域名或密钥。
`apps/idp/wrangler.template.jsonc` 由 `scripts/render-wrangler.mjs` 渲染为本地忽略的 `wrangler.deploy.jsonc`，自定义域名与 SaaS 配置详见 [`docs/DEPLOY-cloudflare.md`](docs/DEPLOY-cloudflare.md)。
