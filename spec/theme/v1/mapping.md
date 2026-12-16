# ThemeSpec v1 映射与接入规范

> 契约文件：`schema.json`（字段定义）、`vectors.json`（跨端一致性向量）。
> 适用于认证托管页、嵌入式登录/账户弹窗、以及面板类内嵌应用（iframe / Web Component）。

## 1. 归属原则

主题来源只由**最顶层页面域名归属**决定，不接受客户端任意覆盖，也不接受租户专属分支：

| 顶层页面域名归属 | 主题来源 |
| --- | --- |
| 租户自有域名 / 租户业务页面（含其内嵌的 auth 或面板 iframe） | 租户配置的 ThemeSpec v1（经平台校验后下发或由租户宿主按规范传入） |
| 面板服务自有域名（直接打开 `/studio`、`/embed` 等） | 面板官方默认风格，忽略租户主题注入 |
| 认证平台自有域名托管页 | 默认官方风格；仅当服务端为该租户开启白标时返回已校验 ThemeSpec |

禁止：任意 CSS/HTML 注入、未校验的 `postMessage` 主题负载、URL 主题参数、自定义字体栈自由字符串、`cssVars` 自由映射、`customCss`。

## 2. 字段约束

- 序列化后 UTF-8 JSON 不超过 **4096 字节**。
- `schemaVersion` 必须为 `1`。
- `mode`：`auto` / `light` / `dark`。
- `preset`：`minimal-saas` / `dark-terminal` / `soft-glass` / `enterprise-slate`；自定义不再使用 `preset: "custom"`，而是不填 `preset` + 受限令牌。
- `color` / `colorDark`：`primary`、`background`、`surface`、`foreground`、`muted`、`border`、`ring`、`danger`、`success`、`warning`。
  - 新写入只接受 `#RRGGBB`；写入路径可传 `null` 表示清除。
  - 读取归一化时非法值按字段丢弃，未知字段（含旧版 `fontFamily` / `fontFamilyMono` / `cssVars` / `customCss`）忽略。
  - `color` 是两套模式的共享基础色板；暗色模式下 `colorDark` 先逐字段覆盖，缺失项回退 `color`，再回退 `preset` 或平台默认暗色板。
- `radius`：`0` 或 `数字 + px|rem|em|%`。
- `font`：`system` / `serif` / `rounded` / `mono`。
- `density`：`compact` / `comfortable`。
- `shadow`：`none` / `soft` / `elevated`。
- `layout`：`controlHeight` / `fontSize` / `spacing` / `maxWidth`，长度规则同 `radius`。

服务端保存入口（管理 API）执行严格校验：必须携带 `schemaVersion: 1`，未知字段、已下线字段、非 `#RRGGBB`、超限体积直接返回 `invalid_request`；读取历史数据时容忍旧字段、`preset: "custom"` 与旧颜色格式（`#RGB` / `rgb()` / `hsl()` / `oklch()` 等），按字段剥离非法值并保留其余有效字段，不因单个旧字段导致整层品牌回退；下一次保存时按 v1 严格校验。

## 3. 对比度回退规则

归一化后按 WCAG 2.2 计算对比度：

- `foreground` 对 `background` ≥ 4.5:1
- `foreground` 对 `surface` ≥ 4.5:1
- `danger` / `success` / `warning` 对 `background` ≥ 3:1

任意一项不达标时**整组颜色回退**到已验证的 `preset` 配色（无 preset 时回退到当前明暗模式的平台默认配色），不允许只替换单个令牌造成半可用配色。

## 4. 优先级

1. 调用方显式 `appearance.variables`（仅 SDK 允许的本地覆盖）
2. 宿主通过 SDK 传入并已归一化的 `themeSpec` / `brandingOverride.theme`
3. 服务端下发的 `branding.theme`
4. 旧字段 `primaryColor` / `borderRadius`
5. `preset`
6. 平台亮/暗默认配色

明暗模式：显式 `themeMode` / `isDark` > `theme.mode`（`light` / `dark`）> `branding.darkMode` > 系统偏好。`preset` 不改变 `isDark`；选择 `dark-terminal` 时请同时设置 `mode: "dark"` 或 `branding.darkMode: "dark"`，确保明暗状态与暗色色板一致。

## 5. 圆角派生

给定 `radius = R`：

- `panel = R`
- `control = max(0, R - 2px)`
- `badge = max(0, R - 4px)`

`radius = "0"` 时三者均为 `0`。派生在 auth 侧输出 `--radius-lg` / `--radius-md` / `--radius-sm`，面板侧对应其面板/控件/徽章圆角变量。

## 6. CSS 变量映射

### 认证侧（`@band-auth/js` / React SDK）

| ThemeSpec | CSS 变量 |
| --- | --- |
| `color.primary` | `--idp-primary`、`--primary` |
| `color.ring`（缺省取 primary） | `--idp-ring`、`--ring` |
| `color.background` | `--idp-bg`、`--background` |
| `color.foreground` | `--idp-fg`、`--foreground`、`--card-foreground` |
| `color.surface` | `--card`、`--surface`、`--surface-header` |
| `color.border` | `--idp-border`、`--border`、`--input` |
| `color.muted` | `--idp-muted`、`--muted-foreground` |
| `color.danger` | `--status-danger`、`--danger` |
| `color.success` | `--status-success`、`--success` |
| `color.warning` | `--status-warning`、`--warning` |
| `radius` | `--idp-radius`、`--radius`、`--radius-lg`、`--radius-md`、`--radius-sm` |
| `font` | `--band-font-sans`、`--font-sans`；mono 栈写入 `--band-font-mono`、`--font-mono` |
| `density` | `--band-control-height`、`--band-control-sm-height`、`--band-control-font-size` |
| `shadow` | `--band-shadow-sm`、`--band-shadow-md` |
| `layout.controlHeight` | `--band-control-height` |
| `layout.fontSize` | `--band-control-font-size` |
| `layout.spacing` | `--band-spacing` |
| `layout.maxWidth` | `--band-auth-max-width` |

### 面板侧（`@band-feed/sdk` 契约，宿主/iframe 共享同一解析器）

| ThemeSpec | CSS 变量 |
| --- | --- |
| `color.primary` | `--feed-accent` |
| `color.foreground` | `--feed-text` |
| `color.muted` | `--feed-muted` |
| `color.background` | `--feed-bg` |
| `color.surface` | `--feed-surface` |
| `color.border` | `--feed-border` |
| `color.success` | `--feed-ok` |
| `color.warning` | `--feed-warn` |
| `color.danger` | `--feed-danger` |
| `radius` | `--feed-radius-panel`、`--feed-radius-control`、`--feed-radius-badge` |
| `font` | `--feed-font-sans`、`--feed-font-mono` |
| `density` | `--feed-control-height`、`--feed-control-font-size`；`compact` 适当收紧间距 |
| `shadow` | `--feed-shadow-sm`、`--feed-shadow-md` |
| `layout.controlHeight` / `fontSize` / `spacing` / `maxWidth` | `--feed-control-height` / `--feed-control-font-size` / `--feed-spacing` / `--feed-content-max-width` |

`warning` 为 v1 新增语义色，四套内置 preset 与默认暗色板均已补齐。

## 7. 内嵌传输约束（iframe / Web Component）

- Web Component 只接受 `.themeSpec` 属性（对象），不接受 JSON 字符串或 CSS 文本。
- `postMessage` 主题更新仅允许：来源 origin 白名单校验、对象字段白名单、≤4 KiB、`schemaVersion === 1`；通过能力声明协商，携带单调递增 `revision`。重复/过期 revision 丢弃。
- 主题更新不得重载 iframe、不得丢失编辑器草稿、不得污染宿主的 `html` / `body` 样式。
- 旧版嵌入宿主未提供 `themeSpec` 时降级为 `theme` + `accentColor`，官方默认外观保持不变；握手完成前的占位界面同样应用已解析主题。

## 8. 验收清单

- 两端对 `vectors.json` 全部向量输出一致。
- 亮/暗模式下的焦点、禁用、错误、加载、空态对比度达标且键盘可达。
- 切换主题不重载 iframe、不丢草稿、不写入宿主全局节点。
- 旧数据读取不导致整层品牌回退；新写入拒绝所有已下线字段。
