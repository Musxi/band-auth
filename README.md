# Zeph Auth

中央身份平台（Central Identity Platform）：为多个网站/租户提供统一 OIDC 身份认证。平台回答「你是谁」，租户回答「你能做什么」。

- 技术栈：Cloudflare Workers + D1，Better Auth 1.7.29（跟随上游，不 fork 核心）
- 当前阶段：Phase 0 工程基线已完成，基础服务开发中
- 文档：`docs/PRD-中央身份平台-v2.3.1.md`（需求）、`docs/PLAN-生产可用与租户一键部署-v1.4.md`（排期）
- 升级手册：`UPGRADING.md`

## 本地开发

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm typecheck
node --test tests/regression/*.test.mjs
node scripts/smoke.mjs --offline
```

## 部署

配置通过 Cloudflare Dashboard 注入，仓库内不保存真实 D1 ID、域名或密钥。
`apps/idp/wrangler.template.jsonc` 由 `scripts/render-wrangler.mjs` 渲染为本地忽略的 `wrangler.deploy.jsonc`。
