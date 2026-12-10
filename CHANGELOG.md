# Changelog

每次正式发版一个章节，由 `node scripts/release.mjs` 从 `.changes/unreleased/` 里的更新碎片自动归档。
版本号格式：`<SemVer> (<YYYYMMDD>v<N>)`，日期按北京时间计算；Git Tag 为 `v<SemVer>-<YYYYMMDD>v<N>`。

> 2026-12-10 之前的章节是根据 Git 提交记录回填的概要，细节以提交信息为准。

## [1.0.0 (20261209v3)] - 2026-12-09

### Fixed
- 三站上线收口：弹窗与生命周期闭环、Passkey 自动填充、Tailwind v4 变体、弹窗 Escape 层叠
- 对齐 Claim 策略、userinfo 隔离、Webhook、白标与 JWT 密钥回退
- 租户 favicon 拦截、登录方式别名缓存、`/error` 响应头与升级工作流路径

## [1.0.0 (20261209v2)] - 2026-12-09

### Fixed
- 门户首包白标注入改为 Worker 优先，新增 `/error` 错误页

## [1.0.0 (20261209v1)] - 2026-12-09

### Fixed
- 防护加固：邮件发送 SSRF、Claim 隔离、组织作用域、安全 Webhook
- 边缘缓存引导数据，隔离租户清单与图标
- SDK：样式以 `ba` 前缀编译、弹窗 OAuth、焦点陷阱与 BFF 安全加固
- 管理后台支持全部 16 种登录方式，OIDC 双 SHA 校验，自检脚本补跨域预检

## [1.0.0 (20261208v1)] - 2026-12-08

### Added
- 第 3 版认证生命周期、Syne 品牌 v1.3、5 通道邮件发送统一实现（提交 7bfdcd7）

## [1.0.0 (20261207v1)] - 2026-12-07

### Added
- 首个生产发布：统一 SemVer + YYYYMMDDvN 版本体系、按 Tag 触发的 Cloudflare 生产部署工作流、api.band 设计系统与多品牌 Logo、`@idp/ui` 组件与 shadcn 兼容注册表
