# AGENTS.md（auth-api-band）

公开仓库。任何 AI 工具打开本仓库先读这一页。

## 技术栈与命令
- 只用 `pnpm`（通过 `corepack pnpm@10.15.0`），**禁止** `npm install` / `yarn` / `bun install`。
- 全量校验：`corepack pnpm@10.15.0 run verify`；IdP 运行时测试：`corepack pnpm@10.15.0 run test:idp`。

## 开工与收工（跨设备、跨应用共享的工作记录）
工作记录和待办不在本仓库，在与本仓库并排的 `../workstodo/`（Gitee 私库 `musxi/workstodo`，各设备一份克隆）：
1. **开工**：读 `../workstodo/AGENTS.md`，然后按其中的开工协议执行并读 `../workstodo/projects/auth-api-band/TODO.md` 与最近两天的 `worklog`。
2. **收工**：用 `../workstodo/scripts/log.sh auth-api-band <你的应用名> --done ... --verified ... --todo ... --next ...` 追加一条记录，更新 `TODO.md`，再执行 `../workstodo/scripts/sync.sh`。
3. 如果读不到 `../workstodo/`（没克隆或当前工具只能访问本目录），在回复里说明，不要编造待办。

## 版本与发版（重要）
- 版本格式 `1.0.0 (20261209v3)`（`<SemVer> (<YYYYMMDD>v<N>)`），日期按**北京时间**；Git Tag `v1.0.0-20261209v3`。
- 当前版本以 `packages/contracts/src/version.ts` 和 `git tag` 为准，不要信文档或聊天记录里的版本号。
- **日常开发、修复一律不要改版本号**（`pre-commit` 钩子会拒绝）。
- **推送 `main` 只跑 CI，不会上线。只有推 `v*` Tag 才会触发生产部署。**
- 每完成一个值得记录的改动，写一个更新碎片：`node scripts/release.mjs --new-change <type> <slug> "说明"`（见 `.changes/README.md`）。
- 发版只用一条命令：`node scripts/release.mjs`（先加 `--dry-run` 预览）。它会计算构建号（以 GitHub 上已有 Tag 为准，防两台机器撞号）、归档更新日志、跑全量校验、提交、打 Tag 并推送。**未经用户确认不要真正发版。**
- 每台机器克隆后执行一次 `sh scripts/setup-hooks.sh` 启用仓库内的 Git 钩子。

## 禁止事项
- 这是公开仓库：提交、更新日志、文档、代码注释里**不得出现任何私有项目名、私有站点域名、客户信息**（`scripts/check-architecture.mjs` 会检查）。
- 不得提交密钥、Token、`.env`。
- 空 `catch {}`、缺密钥时静默降级、用单测 Mock 代替真实运行时验收：一律不允许。
- 凭记忆猜第三方 API 字段或手写标准算法：先检索官方文档和成熟开源实现再动手。
