---
type: added
---
接入统一发版体系：`node scripts/release.mjs`、`.changes/` 更新碎片、`.githooks/` 与 `release.config.json`。

- 推 `main` 只跑 CI，只有推 `v*` Tag 才触发生产部署；构建号按北京时间，以远端已有 Tag 为准防两台机器撞号
- 推 Tag 部署成功后自动创建或更新公开 GitHub Release，更新说明取自 `CHANGELOG.md` 对应章节
- `scripts/check-architecture.mjs` 新增发版文档检查：更新日志、更新碎片、`AGENTS.md` 不得出现私有项目或站点名（词表 Base64 存放）
- 上线动作：每台机器克隆后执行一次 `sh scripts/setup-hooks.sh`
- 下游影响：无
