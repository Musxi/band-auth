---
type: fixed
---
修复全量浏览器 E2E 跨用例限流假失败：E2E harness 单 workerd 实例无 cf-connecting-ip，Better Auth 回退单 IP 共享桶，42 个用例累计登录触发 /sign-in/email 10 次/60s 限流导致后段用例报 Too many requests；新增 opt-in 环境变量 RATE_LIMIT_ENABLED（默认启用、生产不变），仅 E2E harness 显式置 false 关闭限流，全量 42/42 通过。

- 上线动作：无（生产默认启用限流，不受影响）
- 下游影响：无（仅测试环境配置；自有环境如确需关闭限流可显式设 RATE_LIMIT_ENABLED=false，默认不关闭）