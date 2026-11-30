# 共享组件登记（Band Auth 平台后台）

> 规范来源：用户强制约定。复用优先；新增共享组件必须登记 Consumers；色值一律走 `src/styles/theme.css` 的 CSS 变量，禁止写死 HEX；禁止新增渐变 / 新圆角 / 新配色。

## 基底来源
- 组件与主题复制自 `reference/shadcn-admin`（MIT，Vite + React + shadcn/ui + Tailwind v4），仅取基础件，不取业务代码。
- 主题 SSOT：`src/styles/theme.css`（`:root` / `.dark` / `@theme inline`），组件只引用 `bg-background`、`text-foreground`、`border-border` 等语义类。

## 登记

| 组件 | 来源 | Consumers | 备注 |
|---|---|---|---|
| Button | shadcn-admin | 待接入：登录页、后台总览、租户管理 | 唯一按钮入口，禁止自写 `<button>` 样式 |
| Card | shadcn-admin | 待接入：后台总览统计卡、租户管理详情 | |
| Badge | shadcn-admin | 待接入：租户状态、角色标签 | |
| Input / Label | shadcn-admin | 待接入：登录页、租户表单 | |
| Switch | shadcn-admin | 待接入：FR-B50 登录方式开关 | |
| Table | shadcn-admin | 待接入：租户列表、审计日志 | |
| Tabs | shadcn-admin | 待接入：租户详情（配置/登录方式/回执） | |
| Separator / Skeleton | shadcn-admin | 待接入：加载态 | |
| Dialog / AlertDialog | shadcn-admin | 待接入：删除确认、step-up 二次确认 | 高危操作必须走 AlertDialog |

## 新增规则
1. 先在同类页面找可复用件；确认没有才新建。
2. 新建后在本表登记 Consumers，并在 PRD §15 同步。
3. 视觉语言基线：白底 + `border-border` + 语义色 + 现有圆角变量；与参考模块并排截图验证。
