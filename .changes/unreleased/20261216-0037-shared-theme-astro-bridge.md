---
type: added
---
新增 `@band-auth/js/auth` 与 `@band-auth/js/theme` 框架无关核心与统一主题解析器，完善 `@band-auth/astro` 的 JSON 换票桥、安全初始会话与 Astro 5 弹窗示例。

- 上线动作：无（示例接入 D1 时需按 README 初始化会话表）
- 下游影响：`@band-auth/react` 保留原有导出并由共享核心实现支撑，现有接入无需修改。
