# ThemeSpec 变更记录

## v1 (2026-12)

### 新增
- 统一跨端主题契约 `ThemeSpec v1`，固定 `schemaVersion: 1`。
- 新增 `mode`（`auto` / `light` / `dark`）与 `colorDark` 独立暗色色板。
- 新增语义色令牌 `warning`，并补齐四套内置 preset 与默认暗色板。
- 新增圆角派生规则：`panel = radius`，`control = max(0, radius - 2px)`，`badge = max(0, radius - 4px)`。
- 新增跨仓一致性向量 `vectors.json`。
- 新增 4096 字节序列化体积上限与字段级归一化回退。

### 变更
- 颜色严格契约只接受 `#RRGGBB`；严格归一化与写入路径拒绝 RGB/HSL/OKLCH/短 HEX 自由格式，服务端读取历史已存配置时保留旧格式按字段兼容。
- `preset` 仅允许 `minimal-saas` / `dark-terminal` / `soft-glass` / `enterprise-slate`；移除 `preset: "custom"`（无 preset + 受限令牌即自定义）。
- 对比度校验失败由单令牌降级改为整组回退已验证配色。
- 服务端保存严格拒绝未知/已下线字段；读取历史配置时按字段忽略旧字段与非法令牌，不因单个字段导致整层品牌回退。
- `schemaVersion` 在所有严格入口（服务端写入、`normalizeThemeSpecTokens` / `normalizeThemeSpecV1`）均必填且只能为 `1`。

### 移除
- 公开写入契约移除 `fontFamily`、`fontFamilyMono`、`cssVars`、`customCss`。
- 移除管理端自定义 CSS 输入、托管页/门户/Web 弹窗中的自定义 CSS 注入能力。

### 迁移
- 旧 `fontFamily` / `fontFamilyMono` / `cssVars` / `customCss` 在读取时忽略、不再生效；需要字体风格时请改用 `font` 枚举（`system` / `serif` / `rounded` / `mono`）。
- 旧 `primaryColor` / `borderRadius` 仍按 legacy 路径兼容，但新值需满足 `#RRGGBB` / 安全长度规则。
- 旧 `cssVars` / `customCss` 不再生效，需改用 ThemeSpec v1 令牌；如为组件级细调，应由宿主通过公开 API 或自身样式层完成。
