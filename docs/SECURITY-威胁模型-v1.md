# Identity Platform 威胁模型 v1

- 日期：2026-11-30
- 范围：平台（IdP Worker + 自有插件 + 后台）与租户接入链路
- 关联：`docs/PRODUCT-OVERVIEW.md`、`docs/TENANT-INTEGRATION-v1.md`、`tests/FR-TEST-MATRIX.md`
- 方法：STRIDE + 已复现问题驱动的缓解项

## 1. 信任边界

| 边界 | 入口 | 可信输入 | 不可信输入 |
|---|---|---|---|
| B1 浏览器 → IdP | `/sign-in/*`、`/oauth2/*`、`/login`、`/consent` | Cookie（`__Host-` 前缀）、CSRF token | 所有 query/body、`returnTo`、OAuth 参数 |
| B2 租户后端 → IdP | `/platform/*` 管理 API | `client_id + client_secret` + `actor_sub` | 调用方传来的租户/站点 ID、配置草稿 |
| B3 IdP → 外部 IdP / 租户 | discovery、JWKS、back-channel | 平台白名单内的 issuer | discovery 返回的端点、`jwks_uri`、回调 URL |
| B4 管理员 → 后台 | `/admin/*` | 管理员会话（2FA 通过）、Origin 头 | 配置表单、预演结果、模式开关 |

## 2. STRIDE 概要

| 类别 | 主要资产 | 威胁 | 当前缓解 |
|---|---|---|---|
| Spoofing | 管理员会话、租户 client | 口令暴破、login CSRF、品牌钓鱼 | 强制 2FA；OIDC 模式默认禁口令（FR-C14）；state/nonce/PKCE 绑 httpOnly cookie；用户端 client 管理端点全禁（FR-B55） |
| Tampering | 配置、JWT、审计 | 草稿/落盘不一致、JWT 伪造 | 预演 ticket 绑定 env 合并后的生效配置；守卫校验清洗后落盘值（FR-C11）；JWKS 验签 + `kty`/`alg` 对照 + 强制刷新冷却 |
| Repudiation | 租户配置变更、登录事件 | 管理员越权无痕 | 所有 `/platform/*` 写操作写审计（含 `actor_sub`）；preflight/切换记录 ticket 状态 |
| Information disclosure | `user_id`、邮箱、sub | pairwise 被反推、盲匹配泄露 PII | `subScope` 默认 `tenant`；`user_id` 永不作为 claim；盲匹配只回命中与 sub；token 为 opaque |
| Denial of service | 认证端点、JWKS | 无鉴权 back-channel 放大 JWKS、注册洪泛 | JWKS 冷却（30s 内 ≤1 次强制刷新）；Turnstile；按 IP 失败限流；rateLimit 表 |
| Elevation of privilege | 租户/站点权限 | `tenant_admin` 改全局 banned、跨站读策略 | 每次 API 校验 `tenant_id + site_id` 复合键；`site_admin` 只能看单站；四层权限矩阵验收 |

## 3. 已复现问题 → 缓解项（门禁）

以下来自两份审核（平台方案 A + 租户端 OIDC 接入代码 B），全部进入 §5 验收门禁。

| # | 问题 | 缓解 | 验证方式 |
|---|---|---|---|
| B-1 | `sanitizeReturnTo` 被 Tab 绕过 → 开放重定向 | 白名单正则 `^\/(?![\/\\])[\x21-\x7E]*$` + URL 二次解析，控制字符/空白全拒 | 单测：`/\t/evil.com`、`\n`、`\r`、控制字符均拒绝 |
| B-2 | 预演 ticket 未绑定实际生效配置 | ticket 记录 `{issuer, clientId, redirectUri}`（env 合并后）；守卫比对清洗后落盘值 | 单测：预演 A / 切换 B 必须失败；env 覆盖时按生效值比较 |
| B-3 | 守卫校验未清洗草稿，落盘被清空 | 导出 `sanitizeExternalAuth`，先清洗再过守卫 | 单测：`allowedSubjects` 传字符串被拒；超长/超量截断前后一致 |
| B-4 | revoke-all 不清 OIDC 会话 | `clearAllOidcSessions()` 纳入 revoke-all 与模式切换 | 集成测试：吊销后旧 cookie 立即失效 |
| B-5 | state 未与浏览器绑定（login CSRF） | SDK 下发 `idp_oidc_tx` httpOnly 临时 cookie，回调比对 | SDK 测试：跨浏览器回放 callback 被拒 |
| B-6 | 信任 `X-Forwarded-Host/Proto` 推导 redirect_uri | 生产强制 `OIDC_REDIRECT_URI`；pending 保存并在换 token 时复用 | 单测：伪造头不改变 redirect_uri |
| B-7 | OIDC 模式口令通道无限流 | 默认 403，仅 `TENANT_AUTH_FORCE_MODE` 开放；按 IP 限流 + 审计 | 集成测试：强制模式下失败 5 次被限 |
| B-8 | cookie 鉴权带来 CSRF / GET logout | 写请求校验 `Origin`/`Sec-Fetch-Site`；logout 仅 POST | 集成测试：跨站 POST 与 GET logout 均 403 |
| B-9 | 无鉴权 back-channel 放大 JWKS | 强制刷新冷却（30s ≤1 次） | 单测：连续陌生 kid 只触发一次远端拉取 |
| B-10 | SSRF 防护不完整 | `redirect:'manual'`；IPv4/IPv6 私网、环回、链路本地、映射地址全拒；DNS 解析后校验；discovery 端点与 issuer 同源 | 单测：`[::ffff:7f00:1]`、`[fd00::]`、`127.0.0.1.nip.io`、302 到私网全拒 |
| B-11 | `error_description` 回显任意文字 | 无效 state 时固定文案，不回显参数 | 单测：callback 带钓鱼文案只显示固定句 |
| B-12 | JWT `kty`/`alg` 不对应；logout token 带 `nonce` | 加 `kty`↔`alg` 对照表；logout token 禁带 nonce；ID token `alg` 与 discovery 求交集 | 单测：RS256 header + EC JWK 被拒 |
| B-13 | token 端点只支持 `client_secret_post` | 按 `token_endpoint_auth_methods_supported` 自动选择 | 集成测试：basic/post 两种 IdP 均能换 token |
| B-14 | 续期计时器频繁跳转、草稿丢失 | `Math.max` 下限修正；跳转前存 `sessionStorage` | SDK 测试：TTL<90s 不每 5s 跳转；草稿恢复 |
| A-1 | 同域登录页与 `AUTH_UI_ORIGIN` 死循环 | 登录/同意/账号页由 IdP Worker 同域托管，cookie first-party | 集成测试：`/login` 不产生 302 环 |
| A-2 | 用户自助 create-client 品牌钓鱼 | 端点一律 403/404；联名页只显示审核过的元数据 | 集成测试：自建冒充知名租户的 client 不显示 |

## 4. 残余风险（接受）

| 风险 | 理由 | 补偿 |
|---|---|---|
| 会话与 ticket 存进程内存，多实例/重启丢失 | P0 单实例部署；状态丢失等于重新登录，不产生提权 | 上线前确认 Workers 单实例语义；跨实例场景列 P1 |
| 管理员可导出审计快照 | 审计本身含敏感操作元数据 | 快照脱敏、访问写审计、180–400 天保留 |
| 第三方邮件 provider 可读取收件人 | 事务邮件必经 provider | 选合规 provider；正文不含密码/token 明文 |

## 5. 上线门禁（必须全绿）

1. B-1 ~ B-14、A-1 ~ A-2 的回归用例全部通过，其中 B-1/B-10 为 Must。
2. `node scripts/check-migration.mjs` 通过（DDL 无未审漂移）。
3. `node scripts/smoke.mjs --offline` 通过；staging 在线模式通过。
4. PRD §13.3 上线后验证清单逐项留证；§13.0 合规 6 项逐项留证。
5. 渗透测试与 CSP/cookie 检查通过；高危 ≤7 天修复。
