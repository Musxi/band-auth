# Unified Identity Platform (`@idp/*`)

中央身份平台（Central Identity Platform）：为多个网站/租户提供统一 OIDC 身份认证。平台回答「你是谁」，租户回答「你能做什么」。

**第一次接触本项目？先读 [docs/PRODUCT-OVERVIEW.md](docs/PRODUCT-OVERVIEW.md)** —— 项目定位、职责边界、能力地图、需求追踪与当前进度一览。

- 技术栈：Cloudflare Workers + D1，Better Auth 1.7.29（跟随上游，不 fork 核心）
- 当前阶段：Phase 0 工程基线 + Wave 0 测试基础设施已完成，基础服务开发中
- 文档：[`docs/PRODUCT-OVERVIEW.md`](docs/PRODUCT-OVERVIEW.md)（项目概览）、[`docs/DEPLOY-cloudflare.md`](docs/DEPLOY-cloudflare.md)（生产部署手册）、[`docs/SECURITY-威胁模型-v1.md`](docs/SECURITY-威胁模型-v1.md)（安全威胁模型）、[`docs/SOCIAL-PROVIDERS.md`](docs/SOCIAL-PROVIDERS.md)（社交登录接入指南）、[`tests/FR-TEST-MATRIX.md`](tests/FR-TEST-MATRIX.md)（92 条 FR 追踪矩阵）
- 租户接入：[`docs/TENANT-INTEGRATION-v1.md`](docs/TENANT-INTEGRATION-v1.md)（端点、PKCE、回调校验、back-channel、错误码、自检清单）
- 租户 SDK：[`sdks/oidc-client/`](sdks/oidc-client/README.md)（零依赖，授权码 + PKCE、ID Token 验签、back-channel 校验）；接入前先跑 `node scripts/tenant-selfcheck.mjs --issuer <issuer>`
- 升级手册：`UPGRADING.md`

## 本地开发

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm typecheck
node scripts/check-fr-catalog.mjs
node --test tests/regression/*.test.mjs tests/infra.test.mjs
node scripts/smoke.mjs --offline
```

修改 FR 矩阵前先改 `tests/fr-catalog.json`，再运行 `corepack pnpm gen:fr` 重新生成。矩阵禁止手写，CI 会校验两者一致。

## 部署

配置通过 Cloudflare Dashboard 注入，仓库内不保存真实 D1 ID、域名或密钥。
`apps/idp/wrangler.template.jsonc` 由 `scripts/render-wrangler.mjs` 渲染为本地忽略的 `wrangler.deploy.jsonc`。
