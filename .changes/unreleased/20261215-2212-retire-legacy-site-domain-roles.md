---
type: changed
---
明确 Band 家族官网入口为 Band 主站 `/auth/` 页面，`auth.api.band` 仅作为认证服务入口；退场未合并的旧静态官网分支并归档其工作树。

- 上线动作：无（不涉及运行时路由、OIDC issuer 或 CORS 配置变更）
- 下游影响：Band 家族官网统一由 Band 主站 `/auth/` 承担；旧入口不再由本仓库维护
