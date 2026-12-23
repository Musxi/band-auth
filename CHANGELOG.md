# Changelog

每次正式发版一个章节，由 `node scripts/release.mjs` 从 `.changes/unreleased/` 里的更新碎片自动归档。
版本号格式：`<SemVer> (<YYYYMMDD>v<N>)`，日期按北京时间计算；Git Tag 为 `v<SemVer>-<YYYYMMDD>v<N>`。

> 2026-12-10 之前的章节是根据 Git 提交记录回填的概要，细节以提交信息为准。

## [1.0.0 (20261223v1)] - 2026-12-23

### Fixed
- Preserve hosted social sign-in continuation through the provider redirect.

## [1.0.0 (20261221v1)] - 2026-12-21

### Fixed
- 统一登录品牌标题、语言和目标提示，避免密码显示按钮遮挡自动填充。
- 修复全新安装时登录页品牌注入模块缺少 SDK 类型声明的问题。

## [1.0.0 (20261220v1)] - 2026-12-20

### Changed
- 补充多站点登录场景、MIT 许可证与 Better Auth 致谢

### Fixed
- 缩短登录策略缓存窗口，合并重复读取并在配置异常时安全重试。
- 修复多层登录策略冲突时沿用父级方式的问题，保留未配置时的继承，并在保存前检查受影响范围。
- 登录配置读取与品牌加载支持超时恢复，刷新和身份变化后丢弃过期配置，避免旧响应覆盖当前登录方式。
- 限制登录页初始配置等待时间，验证配置不完整时停止受保护登录，保留无站点的正常授权流程。
- 修复品牌编辑器在后台列表刷新时覆盖已填写的主题颜色，切换编辑目标时忽略旧响应。
- 发版提交后校验身份服务和 SDK 配套版本，生成含提交号及 SHA256 的安装包清单。
- 修复 Web 登录组件刷新后首次退出未生效的问题，合并重复退出并允许失败后重试。
- 部署前复用浏览器回归检查，并让登录弹窗测试使用隔离服务端口。

## [1.0.0 (20261217v1)] - 2026-12-17

### Changed
- 补充 Astro + React island 嵌入账户中心示例与同源代理/宿主同步文档
- 支持宿主通过 brandingOverride、localization.providers/errors 配置驱动 @band-auth/react 主题、文案与第三方服务商名称遮蔽
- 统一跨端主题契约为 ThemeSpec v1（新增 warning 语义色、colorDark、layout 与 mode，圆角按面板/控件/徽章派生），并在 `spec/theme/v1/` 冻结 JSON Schema、契约向量与映射规范。

  - 上线动作：无（D1 无需迁移）；历史租户品牌配置读取时自动忽略已下线字段，下一次保存按新契约校验。
  - 下游影响：`branding.theme` 写入严格拒绝 `preset: "custom"`、`fontFamily` / `fontFamilyMono` / `cssVars` / `customCss` 及非 `#RRGGBB` 颜色；嵌入面板使用 `@band-auth/js/theme` 同一份 `spec/theme/v1/vectors.json` 对齐 CSS 变量与圆角派生；`@band-auth/js/theme` gzip 预算随归一化逻辑调整为 9 KB。

### Fixed
- CI 工作流固定运行器为 ubuntu-24.04，避免 ubuntu-latest 升级到 26.04 导致 Playwright 1.52 无法安装 Chromium 使 E2E 门禁失败

## [1.0.0 (20261216v2)] - 2026-12-16

### Added
- 账号中心界面模式 accountUiMode 与登录界面解耦，新增 customAccountUrl/siteUrl 站点配置；托管账号页顶栏新增「返回网站」按钮，服务端 OAuth 重定向与 SDK 按受信任站点 Origin 安全改写账号落地页
- 主题令牌升级 v2：亮暗双 palette(colorDark)、自定义字体栈、布局令牌与受控 CSS 变量，SDK/弹窗/托管门户/管理台共用唯一解析器 @band-auth/js/theme
- 主题令牌 v2 补齐写入路径与管理台编辑器：governance 严格校验并逐键继承合并 colorDark/fontFamily/fontFamilyMono/layout/cssVars（此前保存会丢弃 v2 字段），品牌白标编辑器新增深色独立色板、自定义字体栈与布局令牌可视化编辑
- 新增 @band-auth/react <AccountView hiddenCards> 卡片过滤能力（支持隐藏 passkeys 等任意卡片并联动导航与数据请求），并验证 BandAuthProvider capabilities 覆写可同时隐藏登录与账户中心 Passkey 入口；补充内嵌跨站 Passkey 能力边界文档。

### Changed
- 完善租户端登录/注册/找回/重置/邮箱验证的品牌与文案变量：移除门户硬编码图标与文案，扩展品牌 copy 契约与管理台编辑，登录弹窗支持完整内置流程与受控回跳，并明确文档中的 SDK 内置流程与托管页两种标准接入方式
- 补齐 Astro 静态/混合渲染与 View Transitions 弹窗生命周期示例和验证脚本，明确 SSR 导入无 window 访问与静态站点同源 BFF 反代边界
- 清理门户与管理台遗留硬编码文案，统一接入本地化词典与 SDK 文案，修复刷新会话导致的 2FA 状态丢失并同步 E2E 选择器
- 架构门禁私有词表缺失在发版时失败闭合、git 命令异常不再静默放行内部文档跟踪校验，CI 新增 Playwright E2E 门禁

### Fixed
- 修复 Passkey 在跨源 Web Component + BFF 场景下因校验来源仅包含认证域而拒绝业务域 origin 的问题；现在仅放行与 rpID 同域的受信任 origin
- 修复 band-auth-selfcheck 仅传 --astro-bff 时 CORS 预检比对来源为空导致误报的问题，并补充只读邮件告警与回归覆盖
- UserButton 通过 collectTrustedSiteOrigins 放行经校验的租户自有域名 customAccountUrl/siteUrl，修复外部账号页被误拦截
- BFF 换票后自动拉取 UserInfo 补充 email/name 等 profile claims（此前 ID token 不含导致会话 user 对象缺字段）；oidc-client 新增 fetchUserInfo；Astro SDK 补 isPrerendered 类型声明与 node:sqlite 测试守卫；静态验收脚本增加登录会话闭环

  - 上线动作：无
  - 下游影响：server SDK 换票后默认拉取 UserInfo（可经 `fetchUserInfo: false` 关闭），产物 gzip 体积预算相应由 15 KB 上调至 16 KB（仅 CI 门禁契约调整，无运行时破坏性变更）
- 品牌白标编辑器首次加载回填完成前保持表单禁用（loading 初始 true），修复异步加载重置覆盖用户抢先输入、导致主题令牌 v2 字段保存丢失的竞态；新增 TC-P1-23 浏览器端到端验收（字体栈/布局/深色色板编辑→保存→经 API 复核持久化）。

  - 上线动作：无
  - 下游影响：无（管理台内部修复，托管门户与 SDK 主题消费逻辑不变）
- 修复全量浏览器 E2E 跨用例限流假失败：E2E harness 单 workerd 实例无 cf-connecting-ip，Better Auth 回退单 IP 共享桶，42 个用例累计登录触发 /sign-in/email 10 次/60s 限流导致后段用例报 Too many requests；新增 opt-in 环境变量 RATE_LIMIT_ENABLED（默认启用、生产不变），仅 E2E harness 显式置 false 关闭限流，全量 42/42 通过。

  - 上线动作：无（生产默认启用限流，不受影响）
  - 下游影响：无（仅测试环境配置；自有环境如确需关闭限流可显式设 RATE_LIMIT_ENABLED=false，默认不关闭）
- 修复托管门户登录落地与直接访问 /account 未按 accountUiMode=custom/customAccountUrl 分流：登录成功、自动登录与直接访问托管账号页均安全跳转自定义账号中心并透传 client_id/return_to/redirect/oauth_query，同时服务端 custom-ui-redirect 仅在 accountUiMode=custom 时改写默认 /account（embedded/hosted 保持托管页）。

## [1.0.0 (20261216v1)] - 2026-12-16

### Added
- 新增 `@band-auth/web` 框架无关登录弹窗 Web Component（`<band-auth-signin-modal>` / `mountBandAuthModal`），支持 Shadow DOM 隔离、按需加载、统一主题、SSR 导入安全与完整登录流程。

  - 上线动作：无
  - 下游影响：非 React 站点（含 Astro）可按需安装 `@band-auth/web`，无需引入 React 宿主依赖。
- 新增 `@band-auth/js/auth` 与 `@band-auth/js/theme` 框架无关核心与统一主题解析器，完善 `@band-auth/astro` 的 JSON 换票桥、安全初始会话与 Astro 5 弹窗示例。

  - 上线动作：无（示例接入 D1 时需按 README 初始化会话表）
  - 下游影响：`@band-auth/react` 保留原有导出并由共享核心实现支撑，现有接入无需修改。

### Changed
- 明确 Band 家族官网入口为 Band 主站 `/auth/` 页面，`auth.api.band` 仅作为认证服务入口；退场未合并的旧静态官网分支并归档其工作树。

  - 上线动作：无（不涉及运行时路由、OIDC issuer 或 CORS 配置变更）
  - 下游影响：Band 家族官网统一由 Band 主站 `/auth/` 承担；旧入口不再由本仓库维护
- 完善 React SDK 登录弹窗动效预设、背景隔离、请求防串写与 Turnstile 分级重试/校验

## [1.0.0 (20261215v4)] - 2026-12-15

### Fixed
- 无 ExecutionContext waitUntil 托管时跳过边缘缓存后台写入，避免测试隔离存储偶发清理失败

## [1.0.0 (20261215v3)] - 2026-12-15

### Fixed
- 修复 React 嵌入式登录弹窗的品牌回退、注册与找回密码入口、资源加载失败及 Turnstile 加载超时体验。

  - 弹窗内置注册与找回密码视图切换；传入安全外部地址或回调时优先使用。
  - 品牌与登录方式请求失败时保留初始品牌数据并展示明确错误提示与重试；相对路径品牌资源按当前页面来源解析。
  - Turnstile 增加加载超时、脚本/渲染错误提示与重试，不绕过验证。
  - React SDK 复用现有 AuthView 承载弹窗内注册与找回密码视图；门户登录页资源失败提示改用统一错误状态，边缘引导回退请求并行化。
  - 上线动作：无（需重新构建并发布 SDK 制品）。
  - 下游影响：使用 React SDK 的站点需同步更新到新版本；宿主传入的找回密码/注册外部地址与回调保持优先。
- 托管认证页在缺少站点 Logo 时改用中性图标兜底，避免渲染单字徽章；移除注册页重复的登录入口。

  - 无站点 Logo 且启用白标隐藏平台品牌时，托管认证页外壳统一使用中性图标，真实 Logo 仍由站点品牌配置决定。
  - 注册页移除与注册表单内重复的“已有账号？立即登录”入口。
  - 上线动作：无。

## [1.0.0 (20261215v2)] - 2026-12-15

### Fixed
- 修复 React 嵌入式登录弹窗的品牌回退、注册与找回密码入口、资源加载失败及 Turnstile 加载超时体验，并减少主入口分包请求。

  - 弹窗内置注册与找回密码视图切换；传入安全外部地址或回调时优先使用。
  - 品牌与登录方式请求失败时保留初始品牌数据并展示明确错误提示与重试；相对路径品牌资源按当前页面来源解析。
  - Turnstile 增加加载超时、脚本/渲染错误提示与重试，不绕过验证。
  - React SDK 主入口改为单文件构建，管理台入口共享同一认证上下文；门户引导回退请求并行化。
  - 上线动作：无（需重新构建并发布 SDK 制品）。
  - 下游影响：使用 React SDK 的站点需同步更新到新版本；管理台入口须与主入口使用同一版本。

## [1.0.0 (20261215v1)] - 2026-12-15

### Added
- 接入统一发版体系：`node scripts/release.mjs`、`.changes/` 更新碎片、`.githooks/` 与 `release.config.json`。

  - 推 `main` 只跑 CI，只有推 `v*` Tag 才触发生产部署；构建号按北京时间，以远端已有 Tag 为准防两台机器撞号
  - 推 Tag 部署成功后自动创建或更新公开 GitHub Release，更新说明取自 `CHANGELOG.md` 对应章节
  - `scripts/check-architecture.mjs` 新增发版文档检查：更新日志、更新碎片、`AGENTS.md` 不得出现私有项目或站点名（私有词表仅保存在本机）
  - 上线动作：每台机器克隆后执行一次 `sh scripts/setup-hooks.sh`
  - 下游影响：无
- 新增工作空间管理员邀请、接受与撤销流程，并提供管理界面和门户接受页。上线动作：需应用 D1 增量迁移 0002_workspace_admin_invitations.sql。下游影响：工作空间管理员可邀请已验证邮箱加入管理。

### Changed
- 新增数据库迁移运行手册：覆盖 0001→0002 升级、全新安装、备份书签、执行后验收与回滚边界。
- 补充租户接入文档：跨域白名单按用户池聚合，post_logout_redirect_uri 需与已登记回跳地址逐字符一致。

### Fixed
- 修复 React 登录弹窗与组织切换菜单的 Escape 事件处理，避免关闭非顶层弹层。下游影响：使用相关 React SDK 组件时，嵌套对话框按预期逐层关闭。
- 修复同域托管时缺失的静态资源错误返回门户 HTML 的问题，门户与管理台页面仍可直接访问。
- 修复门户登录成功时重复查询管理权限并触发两次跳转的问题，补充邮箱验证码、Passkey 与升级审批的浏览器验收。
- 修复管理台切换到用户视图后，尚未完成的搜索仍可能触发用户列表刷新并报错的问题。
- 修复直接授权与邮件邀请并发时可能重复授予工作空间管理员的问题。同一账号有待处理邀请时，需先接受或撤销邀请；不同用户池的同邮箱账号互不影响。
- 修复账户中心退出登录时守卫跳转与手动跳转并发导致的重复导航。
- 修复自定义域名未带 `client_id` 时登录页标题回退到共享池内部名称的问题：优先使用绑定站点的显示名称，无站点时仍回退到池名称。
- 为边缘公开缓存读取、写入与失效等待增加有界超时，避免挂起 Promise 拖死公开元数据请求或 `waitUntil`；补充冷解析 D1 预检基线测试。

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
