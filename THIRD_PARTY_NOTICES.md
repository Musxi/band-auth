# 第三方开源组件许可声明（Third-Party Notices）

本项目在前端 SDK 组件设计、交互状态机及认证基础设施中，参考、依赖或基于 MIT 协议移植了以下第三方开源项目的实现。按照 MIT 许可证要求，在此完整保留原项目版权声明、许可文本以及实际移植文件目录清单。

---

## 1. better-auth-ui

- **项目主页 / 仓库**：https://github.com/daveycodez/better-auth-ui （https://better-auth-ui.com）
- **许可证**：MIT License
- **实际参考与移植基线 Commit**：`1690f0d666b3702eaa180d63c0e937096e8d6b9a`
- **已完成移植组件与文件清单（`sdks/react/src/**`）**：
  - **入口与基础守卫**：`account-switcher.tsx`、`redirect-to-sign-in.tsx`、`safe-url.ts`、`signed-in.tsx`、`signed-out.tsx`、`user-button.tsx`
  - **C 端认证视图（`auth/`）**：`anonymous-upgrade.tsx`、`auth-view.tsx`、`one-tap.tsx`、`passkey-button.tsx`、`password-recovery-views.tsx`、`provider-buttons.tsx`、`sign-in-form.tsx`、`sign-in-two-factor-step.tsx`、`sign-up-form.tsx`、`turnstile-slot.tsx`
  - **个人账户中心（`account/`）**：`account-view.tsx`、`api-keys-card.tsx`、`avatar-card.tsx`、`backup-codes-dialog.tsx`、`connected-accounts-card.tsx`、`delete-account-card.tsx`、`email-card.tsx`、`passkeys-card.tsx`、`password-card.tsx`、`phone-card.tsx`、`profile-card.tsx`、`sessions-card.tsx`、`two-factor-card.tsx`
  - **多租户组织与设备码授权（`organization/` & `device/`）**：`accept-invitation.tsx`、`create-organization-dialog.tsx`、`invitations-card.tsx`、`leave-organization-dialog.tsx`、`members-card.tsx`、`org-shared.ts`、`organization-api-keys-card.tsx`、`organization-settings-card.tsx`、`organization-switcher.tsx`、`organization-view.tsx`、`roles-card.tsx`、`teams-card.tsx`、`device/device-approval.tsx`
  - **M4 新增 B 端管理与嵌入微件套件（`admin/`）**：`admin-console.tsx`、`admin-errors.ts`、`admin-i18n.ts`、`admin-i18n-zh.ts`、`admin-shared.tsx`、`admin-types.ts`、`api-keys-management.tsx`、`audit-log-viewer.tsx`、`create-user-dialog.tsx`、`invitations-management.tsx`、`invite-user-dialog.tsx`、`organizations-management.tsx`、`roles-permissions.tsx`、`scim-connections-section.tsx`、`sessions-management.tsx`、`site-claims-section.tsx`、`sso-scim-portal.tsx`、`teams-management.tsx`、`user-detail-sheet.tsx`、`users-management.tsx`、`webhooks-management.tsx`、`widget-client.ts`
- **核心认证安全守卫（`sdks/js/src/auth/`）**：`sdks/js/src/auth/safe-url.ts`（由 React SDK `safe-url.ts` 迁移为框架无关核心实现）
- **源码标注约定**：`sdks/**` 中全部基于该项目移植或改编的源码文件，均已在文件头部保留 `Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md` 标注，并由 `scripts/check-architecture.mjs` 自动化门禁持续校验。

```text
MIT License

Copyright (c) 2025 daveycodez

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## 2. Better Auth

- **项目主页 / 仓库**：https://github.com/better-auth/better-auth （https://better-auth.com）
- **版本**：`1.7.29`
- **许可证**：MIT License
- **使用范围**：服务端身份认证与 OIDC / MFA / Passkey / Organization / API Key / Device Authorization 核心运行时引擎（严格遵循零 Fork 与适配器隔离）。

```text
The MIT License (MIT)
Copyright (c) 2024 - present, Bereket Engida

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the “Software”), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```
