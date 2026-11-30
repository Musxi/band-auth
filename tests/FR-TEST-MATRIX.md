# FR 测试用例矩阵（92 条）

> 关联：PRD v2.4.0 §六/§八、PLAN v1.4.3 D5（待升级到 v1.5.0）、docs/CHECKLIST-生产验收-v1.md（待同步）
>
> v2.4.0 冲突裁决：社交登录改为 P0 必做；原项目功能必须代码级全量接入；邮件验证/找回密码必须闭环；保留不 fork Better Auth 核心的无损升级红线。

> 编号规则：`TC-<FR 编号>`。状态：`待写`（骨架）→ `已实现` → `已通过`。
> 优先级 P0 的 B-1 开放重定向与 B-10 SSRF 已先落地为可执行用例（见 `tests/regression/`）。

| 用例 ID | FR | 需求摘要 | 优先级 | 阶段 | 状态 |
|---|---|---|---|---|---|
| TC-FR-B01 | FR-B01 | 必须支持邮箱 + 密码注册 | Must | 1 | 待写 |
| TC-FR-B02 | FR-B02 | 必须支持邮箱验证，未验证邮箱不得登录、不得授权（发信闭环见 B57） | Must | 1 | 待写 |
| TC-FR-B03 | FR-B03 | 必须支持找回密码（发信闭环见 B57） | Must | 1 | 待写 |
| TC-FR-B04 | FR-B04 | 密码必须用 scrypt 哈希 | Must | 1 | 待写 |
| TC-FR-B05 | FR-B05 | 邮箱域策略必须分两层 | Must | 1 | 待写 |
| TC-FR-B06 | FR-B06 | 登录与验证类端点必须限流 | Must | 1 | 待写 |
| TC-FR-B07 | FR-B07 | 会话状态必须以 D1 为准 | Must | 1 | 待写 |
| TC-FR-B08 | FR-B08 | 公开端点必须由 Turnstile 保护 | Must（生产） | 1 | 待写 |
| TC-FR-B09 | FR-B09 | 用户删除必须有冷静期、可撤销与墓碑 | Must | 1 | 待写 |
| TC-FR-B10 | FR-B10 | 必须暴露 OIDC discovery | Must | 1 | 待写 |
| TC-FR-B11 | FR-B11 | 授权端点必须强制 code + PKCE S256 | Must | 1 | 待写 |
| TC-FR-B12 | FR-B12 | 必须提供 JWKS 与密钥轮换 | Must | 1 | 待写 |
| TC-FR-B13 | FR-B13 | 必须签发 ID token 与 UserInfo，claim 按 scope + client  | Must | 1 | 待写 |
| TC-FR-B14 | FR-B14 | 必须精确匹配 redirect_uri 与 post-logout URI | Must | 1 | 待写 |
| TC-FR-B15 | FR-B15 | 必须支持 RP-initiated logout | Must | 1 | 待写 |
| TC-FR-B16 | FR-B16 | 安全事件必须扩散且有两个可测指标 | Must | 1 | 待写 |
| TC-FR-B17 | FR-B17 | 必须按 client 释放 claims | Must | 1 | 待写 |
| TC-FR-B18 | FR-B18 | 必须提供 introspection / revocation | Must | 1 | 待写 |
| TC-FR-B19 | FR-B19 | 必须支持创建 confidential client | Must | 1 | 待写 |
| TC-FR-B20 | FR-B20 | 租户配置必须覆盖接入全部字段 | Must | 1 | 待写 |
| TC-FR-B21 | FR-B21 | client_secret 必须可非破坏性轮换 | Must | 1 | 待写 |
| TC-FR-B22 | FR-B22 | 租户状态必须有完整生命周期 | Must | 1 | 待写 |
| TC-FR-B23 | FR-B23 | `sub` 策略必须按 client 可配置，默认 pairwise，并禁用 JWT acces | Must | 1 | 待写 |
| TC-FR-B24 | FR-B24 | 必须支持站点管理员委托（含脱敏与盲匹配） | Must | 1 | 待写 |
| TC-FR-B25 | FR-B25 | 租户创建 API 必须受严格保护 | Must | 1 | 待写 |
| TC-FR-B26 | FR-B26 | 联名登录页必须只用可信元数据 | Must | 1 | 待写 |
| TC-FR-B27 | FR-B27 | 总览必须展示核心指标 | Must | 1 | 待写 |
| TC-FR-B28 | FR-B28 | 用户管理必须覆盖身份操作 | Must | 1 | 待写 |
| TC-FR-B29 | FR-B29 | 审计日志只读且按区间留存 | Must | 1 | 待写 |
| TC-FR-B30 | FR-B30 | 权限必须四层矩阵 | Must | 1 | 待写 |
| TC-FR-B31 | FR-B31 | 危险操作必须二次确认与 step-up | Must | 1 | 待写 |
| TC-FR-B32 | FR-B32 | 首个 Super Admin 必须安全引导 | Must | 1 | 待写 |
| TC-FR-B33 | FR-B33 | 后台必须由强制 2FA 保护并有恢复机制 | Must | 1 | 待写 |
| TC-FR-B34 | FR-B34 | 密钥必须集中管理并有轮换方案 | Must | 1 | 待写 |
| TC-FR-B35 | FR-B35 | 平台必须做到租户接入零改动 | Must | 1 | 待写 |
| TC-FR-B36 | FR-B36 | 必须交付沙箱与接入规范 | Must | 1 | 待写 |
| TC-FR-B37a | FR-B37a | 模型与规则：身份主键是 `user_id`；绑定规则、合成邮箱规则、解绑防锁死生效 | Must | 1 | 待写 |
| TC-FR-B37b | FR-B37b | 多标识符联调 | Must | 2 | 待写 |
| TC-FR-B38 | FR-B38 | 必须支持用户名登录（v2.4.0：P0 代码接入，租户可开） | Must | 1（P0 接入）/ 2（启用） | 待写 |
| TC-FR-B39 | FR-B39 | 必须支持手机号 OTP 登录（v2.4.0：P0 代码接入，资质未决前生产不启用） | Must | 1（P0 接入）/ 2（启用） | 待写 |
| TC-FR-B40 | FR-B40 | 必须支持微信扫码登录（v2.4.0：P0 代码接入，TLPU 默认关；unionid 严格拒登） | Must（代码接入）/ Should（TLPU 启用受 SP-13 阻塞） | 1（P0 接入）/ 2（启用） | 待写 |
| TC-FR-B41 | FR-B41 | 协议基线参数必须固化 | Must | 1 | 待写 |
| TC-FR-B42 | FR-B42 | back-channel logout token 规范 | Must | 1 | 待写 |
| TC-FR-B43 | FR-B43 | 事件 outbox、投递与回执 | Must | 1 | 待写 |
| TC-FR-B44 | FR-B44 | 必须提供 claim 管理接口 | Must | 1 | 待写 |
| TC-FR-B45 | FR-B45 | 必须提供终端用户自助中心 | Must | 阶段 1：邮箱/密码/会话/授权/注销；阶段 2：绑定/解绑 | 待写 |
| TC-FR-B46 | FR-B46 | 必须禁用危险的内置端点 | Must | 1 | 待写 |
| TC-FR-B47 | FR-B47 | 必须支持租户级阻断 | Must | 1 | 待写 |
| TC-FR-B48 | FR-B48 | 必须满足 Web 安全基线 | Must | 1 | 已实现 |
| TC-FR-B49 | FR-B49 | 必须有备份恢复与降级预案 | Must | 1 | 待写 |
| TC-FR-B50 | FR-B50 | 登录方式必须可配置且服务端强制生效（v2.4.0：覆盖全部社交/官方 provider） | Must | 1（P0） | 待写 |
| TC-FR-B51 | FR-B51 | 全局用户池与跨租户身份识别 | Must | 1（模型 + S/R 验证）/ 2（TLPU 实接入） | 待写 |
| TC-FR-B52 | FR-B52 | 静默登录必须是网站级选项 | Must | 1（配置模型 + 多站行为，S/R 验证） | 待写 |
| TC-FR-B53 | FR-B53 | 租户侧 SDK 必须作为 P0 交付物 | Must | 1 | 待写 |
| TC-FR-B54 | FR-B54 | `sub` 作用域必须租户级可配 | Must | 1 | 待写 |
| TC-FR-B55 | FR-B55 | 用户端 client 管理端点必须禁用 | Must | 1 | 待写 |
| TC-FR-C01 | FR-C01 | 必须注册 client 并保管 secret | Must | secret 只经环境变量注入，不进前端/仓库 | 待写 |
| TC-FR-C02 | FR-C02 | 登录入口必须跳转 IdP | Must | 携带 state + nonce + PKCE S256 + | 待写 |
| TC-FR-C03 | FR-C03 | 必须服务端换 token 并建本站会话 | Must | 服务端 POST token；用 JWKS 验签 ID to | 待写 |
| TC-FR-C04 | FR-C04 | 本站会话 TTL 与续期必须受控 | Must | ① 本站会话绝对 TTL ≤15 min，且每次敏感写操作前 | 待写 |
| TC-FR-C05 | FR-C05 | 必须以 `sub` 为关联键 | Must | Given 用户改邮箱/换手机，When 再次登录，Then | 待写 |
| TC-FR-C06 | FR-C06 | 本站 RBAC 必须独立 | Must | 中央用户为普通身份，访问租户后台仍按本站矩阵；IdP 不授予 | 待写 |
| TC-FR-C07 | FR-C07 | 必须处理 logout 与安全事件通知 | Must | 提供 back-channel 端点；校验 `typ`、签名 | 待写 |
| TC-FR-C08 | FR-C08 | 本站业务库禁止存身份秘密 | Must | Given OIDC 登录完成，When 检查租户业务库，T | 待写 |
| TC-FR-C09 | FR-C09 | 租户必须提供本站用户管理页 | Must | 页面在租户后台（如 TLPU admin）自建，数据源以 ` | 待写 |
| TC-FR-C10 | FR-C10 | 必须支持一个租户下多个网站 | Must | Given 租户 T，When 创建/绑定多个网站，Then | 待写 |
| TC-FR-C11 | FR-C11 | 必须提供租户后台一键接入向导 | Must | Given 非技术租户管理员，When 在租户后台点“一键接 | 待写 |
| TC-FR-C12 | FR-C12 | 必须支持同租户多站 SSO 与三档登出 | Must | Given 用户在站 A 登录，When 访问站 B 且 ` | 待写 |
| TC-FR-C13 | FR-C13 | 租户/网站策略必须分层继承 | Must | Given 平台默认、租户策略、网站策略，When 解析登录 | 待写 |
| TC-FR-C14 | FR-C14 | OIDC 模式下口令通道必须受限 | Must | Given 租户站以 OIDC 模式运行，When 未设置  | 待写 |
| TC-FR-L01 | FR-L01 | 申请人必须使用独立登录入口 | Must | Given 申请人，When 访问 `/apply/logi | 待写 |
| TC-FR-L02 | FR-L02 | 必须支持双认证共存 | Must | 本地管理员 token 与申请人 OIDC 会话到达 `re | 待写 |
| TC-FR-L03 | FR-L03 | 匿名申请必须保持并支持防预抓取认领 | Must | ① 确认邮件带一次性认领链接（72 h）；② `GET /a | 待写 |
| TC-FR-L04 | FR-L04 | 申请人必须能读取本人状态 | Must | `GET /api/applications/mine` 只 | 待写 |
| TC-FR-L05 | FR-L05 | 已登录提交必须写 `sub` | Must | `applications` 增加 `idp_sub`（命名 | 待写 |
| TC-FR-L06 | FR-L06 | 录取不得产生第二套密码身份 | Must | 申请人已有中央身份时，`enrollStudent()` 只 | 待写 |
| TC-FR-L07 | FR-L07 | 必须维持双 schema 纪律 | Must | 生产 D1 `students.year`、本地 SQLit | 待写 |
| TC-FR-L08 | FR-L08 | 必须实现 back-channel 端点 | Must | 满足 FR-C07；平台下发 logout/删除事件，TLP | 待写 |
| TC-FR-L09 | FR-L09 | 本站 13 权限点必须不受 IdP 影响 | Must | 中央用户改角色，TLPU 权限仍按 `Super Admin | 待写 |
| TC-FR-L10 | FR-L10 | 业务邮件必须与平台密钥隔离 | Must | TLPU 使用自己的 Resend key 与已验证发信域， | 待写 |
| TC-FR-U01 | FR-U01 | 必须提供完整登录页面集 | Must | 至少覆盖：`/login`、`/register`、`/ve | 待写 |
| TC-FR-U02 | FR-U02 | 页面必须可品牌化且不泄露内部错误 | Must | Given 租户/网站品牌配置，When 渲染登录页，The | 待写 |
| TC-FR-U03 | FR-U03 | 必须提供完整事务邮件模板 | Must | 覆盖：验证邮箱、重发验证、重置密码、改邮箱（旧/新）、密码已 | 待写 |
| TC-FR-U04 | FR-U04 | 邮件必须安全可送达 | Must | 链接只指向 `auth.api.band`；token 单次 | 待写 |
| TC-FR-B56 | FR-B56 | 社交登录必做：官方 9 provider + One Tap + OAuth Proxy + 微信 | Must | 1（P0） | 待写 |
| TC-FR-B57 | FR-B57 | 邮件验证、找回密码、OTP、邀请邮件闭环 | Must | 1（P0） | 待写 |
| TC-FR-B58 | FR-B58 | 原项目功能代码级全量接入与 feature registry | Must | 1（P0） | 待写 |
| TC-FR-B59 | FR-B59 | 无损升级契约：零 fork、schema diff、回归、备份恢复 | Must | 1（P0） | 待写 |
| TC-FR-B60 | FR-B60 | 官方插件全量注册：2FA/passkey/admin/organization 等 | Must | 1（P0 接线，P1/P2 启用） | 待写 |
| TC-FR-B61 | FR-B61 | 微信 provider 代码接入与 unionid 严格拒登 | Must | 1（P0 接入，TLPU 默认关） | 待写 |
| TC-FR-B62 | FR-B62 | 账号关联、合成邮箱与解绑防锁死 | Must | 1（P0） | 待写 |
| TC-FR-B63 | FR-B63 | 危险端点 allowlist 与 Super Admin 专属审计 | Must | 1（P0） | 待写 |
