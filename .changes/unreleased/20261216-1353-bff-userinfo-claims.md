---
type: fixed
---
BFF 换票后自动拉取 UserInfo 补充 email/name 等 profile claims（此前 ID token 不含导致会话 user 对象缺字段）；oidc-client 新增 fetchUserInfo；Astro SDK 补 isPrerendered 类型声明与 node:sqlite 测试守卫；静态验收脚本增加登录会话闭环

- 上线动作：无
- 下游影响：server SDK 换票后默认拉取 UserInfo（可经 `fetchUserInfo: false` 关闭），产物 gzip 体积预算相应由 15 KB 上调至 16 KB（仅 CI 门禁契约调整，无运行时破坏性变更）
