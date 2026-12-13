# AGENTS.md（auth-api-band）

公开仓库。任何 AI 工具打开本仓库先读这一页。

## 技术栈与命令
- 只用 `pnpm`（通过 `corepack pnpm@10.15.0`），**禁止** `npm install` / `yarn` / `bun install`。
- 全量校验：`corepack pnpm@10.15.0 run verify`；IdP 运行时测试：`corepack pnpm@10.15.0 run test:idp`。

## 开工与收工
- 工作记录与待办独立于公开仓库。开工先读本机 `docs/internal/work-records.md`，按其中的协议同步并核对待办、近期记录与代码；收工追加记录、更新待办并同步。
- 若本机没有工作记录指引或无法访问记录库，在回复中说明，不要编造待办。
- 本机私有词表为 `docs/internal/private-terms.txt`，一行一词。上述文件均受 Git 忽略，禁止提交。维护者发布前应配置词表并检查 `verify` 的输出。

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
