# Band 产品家族（`api.band`）权威设计规范（Precision Modular — 方案 4）

> **版本**：v1.3 · **适用范围**：Band 产品家族全系应用（**Band API** / **Band Auth** / **Band Feed** 及未来扩展子项目）
> **Token 唯一真源**：[`docs/brand/tokens.css`](./tokens.css)（通过 `scripts/sync-design-tokens.mjs` 同步至 `@idp/ui` 与 `@band-auth/react`）
> **组件注册表真源**：[`packages/ui/registry.json`](../../packages/ui/registry.json) → 静态分发产物 [`docs/brand/registry/index.json`](./registry/index.json)
> **架构基线**：Radix UI + Tailwind CSS v4 + `class-variance-authority` (`cva`) + `lucide-react`

---

## 1. 品牌架构、项目名纪律与 Logo 家族规范

### 1.1 命名层级分离：正式项目名（主展示）vs 访问域名（网络入口）

`api.band` 家族定位为**群 / 模块化开发者能力矩阵（All Primitives in Band）**。为确保视觉识别、代码仓库与产品心智高度统一，全系严格执行**「正式项目名」与「访问域名」职责分离纪律**：

1. **正式项目名（Display Brand Name — 唯一主视觉展示口径）**：
   - 统一遵循 **`Band <Module>`** 命名语法（母品牌词 `Band` 固定在前，能力模块词固定在后；缩写词如 `API`、`AI` 全大写，其余模块词如 `Auth`、`Feed`、`Mail`、`Pay` 首字母大写 Title Case）。
   - **适用范围**：Logo 方形徽章上下阅读顺序、横版锁标右侧字标（Wordmark）、应用顶栏/侧栏品牌区、HTML `<title>` 与 PWA `site.webmanifest`、GitHub 仓库名（`band-auth` / `band-feed`）及 SDK 包命名（`@band-auth/*`）。
2. **访问域名（Access Domain — 仅作网络地址与页脚技术归属）**：
   - 统一遵循 `<sub>.api.band`（根站 `api.band`）。
   - **适用范围**：仅限浏览器 URL、API Endpoint 配置、技术接入文档及页脚版权归属补充说明，**严禁将域名字符串直接作为产品横版 Logo 字标展示**。

| 正式项目名（唯一展示名） | 访问域名 | 中文 / 英文定位 | 品牌主色家族 | 当前状态 |
| --- | --- | --- | --- | --- |
| **Band API** | `api.band` | 群总品牌 · 开发者能力矩阵入口 | 钴蓝（Cobalt Blue） | 核心母品牌 |
| **Band Auth** | `auth.api.band` | 多租户统一认证与账户中心 | 深海青（Teal） | 已落地 |
| **Band Feed** | `feed.api.band` | 结构化信息流与订阅聚合中台 | 陶土橙（Burnt Orange） | 已落地 |
| **Band AI** | `ai.api.band` | 智能推理与网关能力 | 紫靛（Violet） | 预留槽位 |
| **Band Mail** | `mail.api.band` | 事务性与触达邮件通道 | 天青（Sky Blue） | 预留槽位 |
| **Band Pay** | `pay.api.band` | 计费与订阅结算原语 | 翡翠（Emerald） | 预留槽位 |

> **官网与域名职责**：Band 家族的产品介绍与营销入口统一为 [`https://api.band/auth/`](https://api.band/auth/)；Band Auth 的访问域名 `auth.api.band` 仅承担认证服务入口（`/` 重定向 `/login`，保留登录、管理台与 API/OIDC 路径），不再托管旧版静态官网。

### 1.2 Logo 几何结构、双母版分工与资产路径

全系 Logo 采用定制几何**「上彩顶盖 + 精确 `15°` 向上凹入柔角倒 V 折线双舱徽章」**体系，所有官方矢量资产均为 100% 纯闭合 `<path>` 几何轮廓（零 `<text>` 标签、零未展开 `stroke`、单色版采用单路径 `fill-rule="evenodd"` 真透明镂空）：

1. **标准双舱文字母版（`symbol-{light,dark,black,white,mono}.svg` — 用于 `≥ 32px` 独立方形徽章与 `≥ 48px` 应用图标）**：
   - **外框与稳重兜底**：`256×256` 画布内 `(24, 24)` 起点的 `208×208` 圆角方形（`rx=28`），四周保留 **`border=7.5`** 闭合品牌色粗外框，确保在纯白/浅灰页面上下半浅色舱底盘稳固、绝不漂浮。
   - **向上凹入的 `15°` 柔角倒 V 分界**：上方实心色块底边由左右内壁 `y=132` 以精确 **`15.0°`** 倾角向中心**向上凹入**至柔角拱顶 `y=106.14`（柔角平滑半径 `tip_smooth=18`），下方白/暗舱向上嵌接，上下视觉高度比保持均衡、绝不头重脚轻：
     - **上半舱（实心品牌色顶盖 Header Canopy）**：实心品牌主色填充 + 居中反白**全小写 `band`**（`Syne Bold 700` 纯 `<path>` 转曲，光学居中于 `(128, 69)`）；
     - **下半舱（边框兜底模块舱）**：浅色 `#FFFFFF`（暗黑 `#0B1120`）舱底 + 品牌色**全大写模块名 `API` / `AUTH` / `FEED`**（`Syne Bold 700` 纯 `<path>` 转曲，光学居中于 `(128, 174)`，浅色填主色、暗黑填高对比亮阶 `#93C5FD` / `#5EEAD4` / `#FDBA74`）。
   - **阅读动线与大小写纪律**：从上往下自然读作 **`band API` / `band AUTH` / `band FEED`**，与横版组合锁标保持 **100% 大小写统一**（母品牌 `band` 全小写，子模块 `API` / `AUTH` / `FEED` 全大写）。
2. **浏览器标签图标与极小尺寸专用图形母版（`symbol-small.svg` — 专用于浏览器标签页 Favicon 及 `< 32px` 极小角标）**：
   - **同构「上彩下浅」凹顶骨架**：`256×256` 画布内 `208×208`（`rx=34, border=12`），上方保留无文字的紧凑实心品牌色 **`15.0°` 向上凹入柔角倒 V 顶楣**（左右起点 `y=94`，中线拱顶 `y=69.35, tip_smooth=18`），保证大小尺寸图标拥有完全一致的「彩顶凹弧 + 白舱」上下明暗记忆；
   - **高辨识度粗几何微标**：在宽敞的下半舱光学中心 `(128, 155)` 置入粗线条（`≥ 18–22` 单位）纯几何图形：
     - **Band API**（`api`）：**2×2 精密圆角模块阵列**
     - **Band Auth**（`auth`）：**`evenodd` 真镂空粗线条实心挂锁**
     - **Band Feed**（`feed`）：**左下原点 + 两道同心广播弧**
3. **横版组合锁标（`horizontal-{light,dark}.svg` 与 `<BrandLogo />`）—— 双舱徽章成套锁标与主色前缀规范**：
   - **左侧图形标**：在横版组合锁标中，左侧固定采用**标准双舱文字徽章（`standard` 母版：`symbol-light` / `symbol-dark`）**，与右侧字标形成完整的成套识别。
   - **右侧项目名字标（`Syne Bold 700` 同源纯 `<path>` + `52px` 呼吸间距）**：
     - **字标字体与零字体依赖**：统一采用开源商用字体 **`Syne Bold 700`**（SIL OFL 1.1）转曲为纯闭合 `<path>` 轮廓；静态 SVG（`horizontal-{light,dark}.svg`）与 React 组件 `<BrandLogo />` 共享完全同源的 `<path>` 数据，**零运行时字体加载依赖**，确保跨系统、跨宿主像素级一致。
     - **严格大小写规范**：全系 Logo（双舱徽章与横版锁标统一）展示为 **`band API`**、**`band AUTH`**、**`band FEED`**（母品牌词 **`band`** 固定全小写；子模块词 **`API` / `AUTH` / `FEED` / `AI` / `MAIL` / `PAY`** 固定全大写）。
     - **双色归属与净空间距**：左侧标准双舱徽章（右缘 `232`）与右侧字标起点（`284`）之间固定保持 **`52` 单位净空（约徽章内宽的 `25%`）**；其中前缀 **`band` 跟随当前品牌主色**（浅色 `#1D4ED8` / `#0F766E` / `#C2410C`，暗黑态采用高对比亮阶 `#93C5FD` / `#5EEAD4` / `#FDBA74`），后缀子项目词 **`API` / `AUTH` / `FEED`** 采用中性主文字色（浅色 `#0F172A` / 暗黑 `#FFFFFF`）。
4. **子组件 / 开源运行体衍生双行锁标（`agent-horizontal-{light,dark}.svg` — S4 模块词正下方等宽对齐规则）**：
   - **禁止另造第四级方形徽章**：附属开源运行体或工具子组件（如 `Band Feed Agent`、未来的 `CLI` / `Gateway` 等）不单独创建写有 `band / AGENT` 的方形双舱标（避免 5+ 字母挤压变形及跨产品同名组件撞车），左侧永远复用所属主产品的标准双舱文字徽章。
   - **同宽双行几何对仗（保持 `1129×256` 标准总画布不变）**：将上行主产品字标 `band <SUB>` 整体上移 `-28` 单位（顶部与徽章上舱自然呼应），下行子组件大写词（如 **`A G E N T`**，采用 `0.50x` 字高、纯 `Syne Bold 700` `nonzero` 闭合 `<path>`，浅色填次级灰 `#5B677A`、暗黑填 `#94A3B8`）**精确对准上方 `<SUB>` 模块词（如 `FEED` 的 `F` 左缘至 `D` 右缘 `x=698.68..1100.51`）做左右起止等宽字距排布**，在视觉与语义上自然构成 `band` + `[FEED / AGENT]`；在无旁字独立方形/拓扑小节点场景下，使用 `symbol-mono.svg` 单色镂空线框版区分“本地透明开源运行体”与“云端实心主平台”。
5. **资产、字形真源与生成脚本位置**：
   - 矢量与位图资产目录：`docs/brand/logos/api/`、`docs/brand/logos/auth/`、`docs/brand/logos/feed/`（各含 8 个正式 SVG、独立 Web/PWA 图标包 `docs/brand/logos/{api,auth,feed}/web/` 与家族 2x 高清总览图 `docs/brand/logos/brand-showcase.png`）
   - 唯一参数化生成脚本与字形真源：`docs/brand/scripts/generate-brand-logos.py`、`docs/brand/scripts/syne-bold-glyphs.json`
   - 跨项目组件调用入口：`@idp/ui`（`BrandMark` / `BrandLogo`）或 shadcn 兼容注册表 [`docs/brand/registry/brand-mark.json`](./registry/brand-mark.json)

### 1.3 最小尺寸、安全留白与禁止事项

| 场景 | 最小尺寸与母版选用 | 安全留白（Clear Space） |
| --- | --- | --- |
| 浏览器 Favicon / 紧凑侧栏角标（`< 32px`） | `16px × 16px`（必须使用图形母版 `symbol-small.svg` 及导出的 `web/favicon.*`，`<BrandMark size={20..28} />` 自动切换，禁止直接缩小含文字的双舱徽章） | `web/favicon.svg` 内切画布预留 `2%` 边缘视觉缓冲 |
| 独立品牌徽章 / 登录卡片头标 / PWA 图标（`≥ 32px` / `≥ 48px`） | 登录头标 `32px–44px`、PWA 图标 `180px` / `192px` / `512px`（独立无旁字出现时使用完整双舱母版 `symbol-light.svg` / `symbol-dark.svg`，呈现上 `band` 下 `<sub>`） | `maskable-512.png` 主体图形按 `54%` 缩放 100% 落入中心 `40%` 半径安全圆内 |
| 应用顶栏 / 页头横版组合锁标（`BrandLogo`） | 组合高度 `≥ 24px`（左侧固定搭配标准双舱徽章 + 右侧 `band API` / `band AUTH` / `band FEED`） | 四周净空保护区 ≥ 徽章宽度 `0.25x`（`25%`） |

**严格禁止事项**：
1. **禁止语序倒置或用域名冒充横版字标**：严禁使用旧版「上子模块、下彩底 `band`」的倒置徽章；严禁在横版锁标右侧展示 `*.api.band` 域名替代 `band <SUB>` 字标。
2. **禁止改动比例或畸变拉伸**：不得擅自修改 `15°` 柔角 V 分界折线坐标、圆角半径、`46.5 : 53.5` 上下舱比例与锁标词距比例。
3. **禁止在单色资产中使用「假白遮罩」（White Fake Knockout）**：`symbol-black.svg` / `symbol-white.svg` / `symbol-mono.svg` 单色 SVG 必须通过单条 `<path fill-rule="evenodd">` 真实布尔镂空实现，严禁在深/浅图形上叠加白色背景块冒充镂空。
4. **禁止在独立 SVG 资产中直接使用 `<text>` 标签**：所有 SVG 文字锁标必须由 `generate-brand-logos.py` 转曲为精确闭合 `<path>` 轮廓，防止跨系统字体缺失导致版式偏移。
5. **禁止将品牌主色徽章替换为非规范渐变或霓虹高饱和发光效果**。

---

## 2. 经 WCAG AA 实测达标的色彩 Token 体系

> **90 / 10 色彩预算原则**：界面 **90%** 以上面积由高精密中性三层表面与结构分割线构成；**10%** 品牌主色预算**仅允许**用于：Logo 徽章、主 CTA 按钮、侧栏左侧 `2.5px` 激活指示条、分段器/Tab 激活态以及键盘 Focus Ring。严禁大面积铺设品牌色底块。

### 2.1 中性三层表面与文字层级

所有色值均以 **HEX** 为 sRGB 精确基准，并同步给出对应 **OKLCH** 值与实测对比度：

| 语义层级 | CSS Token | 浅色模式（HEX / OKLCH） | 暗黑模式（HEX / OKLCH） | 用途与对比度实测 |
| --- | --- | --- | --- | --- |
| L1 画布 | `--surface-canvas` | `#F3F5F9` / `oklch(0.970 0.006 264.5)` | `#070C17` / `oklch(0.155 0.025 264.0)` | 应用最底层工作区背景 |
| L2 面板 | `--surface-panel` | `#FFFFFF` / `oklch(1.000 0.000 0.0)` | `#0E1525` / `oklch(0.198 0.034 265.4)` | 内容面板、表格、弹层底面 |
| L3 铭牌顶条 | `--surface-header` | `#F8FAFC` / `oklch(0.984 0.003 247.9)` | `#131C30` / `oklch(0.229 0.041 264.9)` | `PanelHeader` 顶条、表头、静音底块 |
| 结构分割线 | `--border-hairline` | `#E2E7F0` / `oklch(0.927 0.013 262.4)` | `#1E293B` / `oklch(0.279 0.037 260.0)` | 面板描边、`1px` 分割线、`hairlineGrid` 间隙 |
| 主文字 | `--text-primary` | `#0F172A` / `oklch(0.208 0.040 265.8)` | `#F1F5F9` / `oklch(0.968 0.007 247.9)` | 标题与核心数据（浅 `17.85:1` / 暗 `16.63:1`） |
| 正文二级 | `--text-secondary` | `#475569` / `oklch(0.446 0.037 257.3)` | `#CBD5E1` / `oklch(0.869 0.020 252.9)` | 正文说明与常规描述（浅 `7.58:1` / 暗 `12.27:1`） |

> **辅助极深槽位（可选）**：`--surface-deep`（浅色 `#EDF1F7` / 暗黑 `#050912`，`oklch(0.140 0.022 261.8)`），仅用于暗黑模式代码槽或侧栏嵌套凹槽底色。
> **L3 表面防呆红线**：应用层（`apps/portal/src/**`、`apps/admin/src/**`）**严禁使用半透明 `bg-muted/*`**（如 `bg-muted/20`、`bg-muted/30`、`bg-muted/40`）替代标准 L3 表面 `bg-[var(--surface-header)]` 或语义表面变量，避免浅/暗模式下发生色彩混合失真与对比度漂移。

### 2.2 审核强制达标语义与边界色（不可擅自改浅）

| 角色 | CSS Token | 浅色模式（HEX / OKLCH） | 暗黑模式（HEX / OKLCH） | 强制合规要求与实测值 |
| --- | --- | --- | --- | --- |
| 画布说明 / 次级文字 | `--text-muted` | `#5B677A` / `oklch(0.511 0.034 259.5)` | `#8492A6` / `oklch(0.656 0.034 257.3)` | 浅色在 `#F3F5F9` 上 **`5.25:1`**；暗黑在 `#050912`–`#131C30` 上 **`5.37–6.30:1`** |
| **输入框独立边框** | `--border-input` | `#8492A6` / `oklch(0.656 0.034 257.3)` | `#64748B` / `oklch(0.554 0.041 257.4)` | **WCAG 1.4.11 ≥ 3.0:1**：浅色 `#FFFFFF` 上 **`3.16:1`**；暗黑 `#0E1525`/`#070C17` 上 **`3.83–4.11:1`**。**严禁复用 `#CBD5E1` / `#334155` 作为表单控件边框！** |
| 成功状态（配 10% 底） | `--status-success` | `#047857` / `oklch(0.508 0.105 165.6)` | `#34D399` / `oklch(0.773 0.153 163.2)` | 浅色配 `rgba(4,120,87,0.10)` 底达 **`4.78:1`**（≥4.5:1）；暗黑配 10% 底达 **`7.95:1`** |
| 警告状态（配 10% 底） | `--status-warning` | `#854D0E` / `oklch(0.476 0.103 61.9)` | `#FBBF24` / `oklch(0.837 0.164 84.4)` | 浅色配 `rgba(133,77,14,0.10)` 底达 **`5.90:1`**，与 `feed` 橙色色相差 **`23.5°`**；暗黑配 10% 底达 **`9.07:1`** |
| **危险操作色** | `--danger` | `#E11D48` / `oklch(0.586 0.222 17.6)` | `#FB7185` / `oklch(0.719 0.169 13.4)` | 专用于实心危险按钮底色（浅色配白字 `#FFFFFF` 达 **`4.70:1`**；暗黑配 `--danger-foreground: #0B1120` 达 **`7.00:1`**）及纯白/深色面板上的危险文字/图标（浅 `#FFFFFF` 上 **`4.70:1`**；暗 `#131C30` 上 **`6.31:1`**、`#0E1525` 上 **`6.77:1`**），浅色与 `feed` 橙色色相差 **`20.8°`** |
| 危险状态（配 10% 底） | `--status-danger` | `#BE123C` / `oklch(0.514 0.198 16.9)` | `#FB7185` / `oklch(0.719 0.169 13.4)` | 专用于 `10%` 浅红底（`--status-danger-soft`）上的危险状态标签：浅色配 `rgba(190,18,60,0.10)` 合成在 `#FFFFFF` 上达 **`5.29:1`**（`#F8FAFC` 上 **`5.06:1`**）；暗黑配 `rgba(251,113,133,0.10)` 合成在 `#0E1525` 上达 **`5.96:1`**（`#131C30` 上 **`5.51:1`**） |

### 2.3 方案 4 三产品主色与未来预留槽位

通过根容器或局部节点 `data-brand="<slug>"` 切换以下四个核心变量：`--primary`、`--primary-foreground`、`--primary-soft`、`--ring`。

#### 已落地产品主色

| 品牌标识 | 浅色 `--primary` (HEX / OKLCH) | 浅色前景色 & 实测 | 暗黑 `--primary` (HEX / OKLCH) | 暗黑前景色 & 实测 |
| --- | --- | --- | --- | --- |
| `api` | `#1D4ED8` / `oklch(0.49 0.21 264)` | `#FFFFFF`（**`6.70:1`**） | `#3B82F6` / `oklch(0.62 0.19 260)` | `#0B1120`（**`5.12:1`**） |
| `auth` | `#0F766E` / `oklch(0.51 0.10 183)` | `#FFFFFF`（**`5.47:1`**） | `#14B8A6` / `oklch(0.70 0.13 180)` | `#042F2E`（**`5.81:1`**） |
| `feed` | `#C2410C` / `oklch(0.54 0.18 39)` | `#FFFFFF`（**`5.18:1`**） | `#F97316` / `oklch(0.70 0.19 48)` | `#0B1120`（**`6.72:1`**） |

#### 未来预留品牌槽位

| 品牌标识 | 定位色相 | 浅色 `--primary` (HEX / OKLCH) | 暗黑 `--primary` (HEX / OKLCH) | 暗黑前景色 |
| --- | --- | --- | --- | --- |
| `ai` | 紫靛（Violet） | `#6D28D9` / `oklch(0.491 0.241 292.6)`（白字 `7.10:1`） | `#8B5CF6` / `oklch(0.606 0.219 292.7)` | 预留槽位占位色（配 `#FFFFFF` 仅 `4.23:1`，配 `#0B1120` 仅 `4.45:1`，均未达正文 AA `4.5:1`），正式启用 `ai.api.band` 前必须重选满足 ≥`4.5:1` 的暗黑色阶 |
| `mail` | 天青（Sky） | `#0369A1` / `oklch(0.500 0.119 242.7)`（白字 `5.93:1`） | `#0EA5E9` / `oklch(0.685 0.148 237.3)` | `#0B1120`（`6.79:1`） |
| `pay` | 翡翠（Emerald） | `#047857` / `oklch(0.508 0.105 165.6)`（白字 `5.48:1`） | `#10B981` / `oklch(0.696 0.149 162.5)` | `#0B1120`（`7.42:1`） |

### 2.4 宿主 / SDK 内联变量防污染条款（强制）

为避免嵌入式 SDK（如 `@band-auth/react` 的 `.band-auth` 容器）或业务 Provider 在暗黑模式与多子品牌场景下破坏主题级联，必须严格遵守以下防污染红线：

1. **按需输出内联变量**：当未收到租户显式白标配置（如 `branding` 或 `appearance.variables`）时，**严禁**向容器 DOM 的 `style` 属性注入任何默认浅色 `--idp-*` 变量（如 `--idp-bg: #FFFFFF`、`--idp-muted: #5B677A`、`--idp-border: #E2E7F0` 等）；此时变量解析函数必须返回空对象 `{}`，将控制权完全交还给 CSS `.dark` 与 `[data-brand]` 级联规则。
2. **禁止在组件内裸写 `--idp-*` 消费变量**：SDK 与业务组件统一通过语义变量（`var(--background)`、`var(--card)`、`var(--surface-header)`、`var(--muted-foreground)`、`var(--border)`、`var(--primary)`、`var(--primary-foreground)`）渲染样式；`--idp-*` 仅作为 `band-auth.css` 中声明的白标覆写通道入口（如 `--primary: var(--idp-primary, #0F766E);`）。
3. **白标主色自动对比度派生**：当租户仅显式传入 HEX `primaryColor` 而未同时传入 `primaryForeground` 时，必须基于 WCAG sRGB 相对亮度自动计算 `#FFFFFF` 或 `#0B1120` 作为 `--idp-primary-foreground`，确保实心主按钮文本对比度稳定达标。

---

## 3. Precision Modular 组件、排版与无障碍基线

### 3.1 技术栈与组件参考实现

- **基础原语**：`Radix UI`（无障碍对话、弹窗、下拉、抽屉、选择、开关与 Tabs 行为）+ `Tailwind CSS v4` + `cva`（变体约束）+ `lucide-react`（图标统一 `stroke="currentColor"`，严禁写死图标颜色，必须跟随父级文本颜色）。
- **仓库共享组件包（`@idp/ui`）**：
  - 主题入口：[`packages/ui/src/theme.css`](../../packages/ui/src/theme.css)（由 `scripts/sync-design-tokens.mjs` 从 `docs/brand/tokens.css` 受管同步）
  - 组件注册表清单：[`packages/ui/registry.json`](../../packages/ui/registry.json)
  - 全量组件入口：[`packages/ui/src/index.ts`](../../packages/ui/src/index.ts)（涵盖原子控件、业务原语、全屏壳层 `AppShell`、品牌标识 `BrandMark`/`BrandLogo` 与完整 Radix 无障碍原语）

### 3.2 圆角、表面层级与组件构造规则

1. **三档严格圆角**：
   - 面板 / 卡片 / 模态框容器（`--radius-panel`）：**`8px`**（Tailwind `rounded-lg` / `rounded-[8px]`，**严禁**使用 `rounded-xl` 及更大圆角破坏精密工程轮廓）
   - 按钮 / 输入框 / 下拉选择框（`--radius-control`）：**`6px`**（Tailwind `rounded-md` / `rounded-[6px]`）
   - 状态标签 / 徽标 / 快捷键提示（`--radius-badge`）：**`4px`**（Tailwind `rounded-sm` / `rounded-[4px]`）
2. **杜绝圆角卡片套娃**：
   - 严禁在 `8px` 面板内部再嵌套多个 `8px` 带阴影圆角子卡片。
   - 多项指标、KV 键值摘要与配置矩阵**必须**使用 **`1px hairlineGrid`**（`gap: 1px` 配 `--border-hairline` 底色，单元格填 `--surface-panel`）。
3. **账户与治理原子面板三段式结构（强制）**：
   - 账户中心与治理控制台中的所有分组设置卡片、数据/配置面板统一采用标准三段式结构：
     1. **L2 卡片容器**：`padding: 0`、`rounded-lg`（`8px`）、`overflow-hidden`、`border border-border bg-card`、无重阴影；
     2. **L3 `PanelHeader` 铭牌顶条**：底色 `var(--surface-header)`、底边 `1px solid var(--border-hairline)`，承载模块标题、辅助描述、关键状态（`StatusText`）及右侧单行操作按钮；**管理台与账户中心数据/配置面板必须统一使用 `@idp/ui` 的 `PanelHeader`，严禁混用裸 `CardHeader`**（仅登录、授权确认、邮箱验证等非工作台居中流程卡片可按需保留轻量 `CardHeader`）；
     3. **`PanelBody` 内容区**：统一内边距承接表单、KV 列表（内部项使用 `1px` `divide-y` 分割而非嵌套小卡片）或 `1px hairlineGrid`；静音底块、提示条、代码预览框与表头均统一使用 `bg-[var(--surface-header)]` 或语义表面变量，**严禁使用半透明 `bg-muted/*`**。
4. **分段器与 Tab 切换**：
   - 视图与筛选切换优先采用 **`1px divide-x` 紧贴式分段器**（`1px` 外框 + 垂直分割线 `divide-x`，激活态应用 `--primary` 或高对比面板态），避免松散药丸（Pill）列表。
5. **主按钮微高光与动效**：
   - 实心主 CTA 按钮统一附加顶部内高光：`box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22)`（Token：`--shadow-btn-highlight`），强化精密硬件质感。
   - 交互过渡统一使用 **`160ms cubic-bezier(0.16, 1, 0.3, 1)`**（Token：`--motion-duration` / `--motion-ease`）。
   - **强制动态降级**：全局必须包含 `@media (prefers-reduced-motion: reduce)` 规则，将动画与过渡时长归零并禁用位移/脉冲效果。

### 3.3 排版与无障碍硬性底线

- **字体栈与加载策略**：
  - 标题（`--font-display`）：`"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`（已淘汰未加载的 `"Manrope"`）
  - 正文（`--font-sans`）：`"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`
  - 等宽数字/代码（`--font-mono`）：`"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`
  - **允许的两种落地策略**：
    1. **默认零外链系统字体回退模式**：不引入外部 CDN（如 Google Fonts），避免私有化部署与离线环境阻塞渲染，直接回退到 `-apple-system` / `BlinkMacSystemFont` / `"PingFang SC"` 等原生系统字体。
    2. **应用内自托管 WebFont 模式**：若应用启用品牌 WebFont，必须采用**应用内自托管 WOFF2** 的 `Plus Jakarta Sans` + `JetBrains Mono`（声明 `font-display: swap`，仅按需加载 `400` / `500` / `600` / `700` 字重）。
  - **仓库同步口径**：[`packages/ui/src/theme.css`](../../packages/ui/src/theme.css) 与 [`sdks/react/src/styles/band-auth.css`](../../sdks/react/src/styles/band-auth.css) 均通过 `scripts/sync-design-tokens.mjs` 直接同步自 [`docs/brand/tokens.css`](./tokens.css)，当前采用零外链系统回退栈，后续启用品牌 WebFont 时仅需接入应用内自托管 WOFF2 资源。
- **等宽对齐强制要求**：所有数字指标、ID（`usr_*` / `app_*`）、Slug、URL、API Key 前缀、时间戳与请求延迟**必须**同时启用 `font-mono` + `tabular-nums`（`font-variant-numeric: tabular-nums`），防止数字跳动。
- **同行表单控件等高纪律与移动端防误触（强制）**：
  - **桌面端同行等高对齐**：水平并排在同一行的 `<input>`、`<select>`（含 Radix `SelectTrigger`）与操作 `<button>` 统一使用 **`40px`** 高度并中线垂直对齐（`items-center`，相邻控件实测高度差必须 ≤ `1px`），杜绝“输入框 `36px`、旁边按钮 `40px` 或底部对不齐”的错位感。
  - **移动端触控热区与防缩放（`< 768px`）**：所有 `<input>`、`<select>`、`<textarea>` 与表单/卡片操作 `<button>` 统一提升至 **`min-height: 44px`**，且输入类控件必须实设 **`font-size: 16px`**，彻底杜绝触控误点与 iOS Safari 聚焦时页面自动放大。
  - **正文辅助字号底线**：C 端及治理台正文说明文字不得低于 **`12px`**（Tailwind `text-xs`，禁止在说明段落中使用 `text-[10px]` / `text-[11px]`）。
- **OTP 验证码输入规范**：
  - 外观可呈现为 6 格精密分割槽，但**底层 DOM 必须使用单个 `<input autocomplete="one-time-code" inputMode="numeric" maxLength={6}>`** 实现，确保原生态支持短信自动填充（WebOTP / iOS AutoFill）以及任意位置**整段粘贴**（禁止拆分 6 个独立 `<input>` 破坏无障碍阅读与粘贴流）。
- **全量表单 Label 绑定**：
  - 每一个输入控件必须配备真实可见（或屏幕阅读器可感知）的 `<label htmlFor="...">` 与对应的 `id` 绑定，禁止仅用 `placeholder` 替代标签。

---

## 4. 认证流与全屏应用壳层规范

### 4.1 Identifier-First 登录流（`auth.api.band`）

1. **单框智能识别与两步渐进展开**：
   - 第一步仅渲染单一标识符输入框，智能识别输入格式为**邮箱 / 用户名 / 手机号**，结合当前应用池（Pool）公开登录策略向第二步渐进展开（密码 / 短信验证码 / Passkey / OIDC 跳转）。
2. **防账号枚举原则**：
   - 分流决策**只能**依据输入格式与认证池的公开策略配置，**严禁**在第一步通过界面分支变化或错误文案暴露“该账号是否存在 / 是否已注册”。
3. **单策略池退化规则**：
   - 当租户应用池仅开启单一认证策略（例如仅密码或仅邮箱验证码）且无复杂分支时，自动退化为一步式直达交互，减少不必要点击。
4. **内联错误恢复**：
   - 认证失败、凭证过期或网络异常必须以**内联提示（Inline Alert）**就近呈现在表单区域内（配合明确语义图标与文字，不依赖纯红框），并直接提供可点击的恢复操作（如“重发验证码”、“使用密码登录”、“返回修改账号”）。

### 4.2 全屏应用壳层（Console & Account Center）

开发者控制台与个人账户中心统一采用精密工程全屏工作区，**严禁使用窄宽度居中卡片容器（如 `max-w-xl mx-auto`）替代完整应用壳层**：

- **固定左侧边栏**：宽度 **`236px`**（`--shell-sidebar-width`），移动端折叠为抽屉；当前选中导航项左侧附 **`2.5px` 宽的 `--primary` 竖向激活条**。
- **顶部栏（Topbar）**：高度 **`54px`**（`--shell-topbar-height`），承载面包屑/租户切换、品牌锁标（或环境标识）及个人账户菜单。
- **主工作区**：L1 画布（`--surface-canvas`）内承载宽屏双栏或 `12` 栅格面板布局，遵循 `L1 → L2 → L3` 三层表面与 `1px hairlineGrid` 信息密度。

---

## 5. 与 `biquan.li` 及跨站关系说明

- **`api.band` 家族内部**：`api.band`、`auth.api.band`、`feed.api.band` 及未来子品牌全系共享本规范与 [`docs/brand/tokens.css`](./tokens.css)，仅通过根节点 `data-brand` 属性切换主色体系，中性表面、圆角、组件规范与无障碍基线完全一致。
- **与 `biquan.li` 的边界**：`biquan.li` 作为独立高频金融终端站点，继续保持其 `0px` 尖角金融终端独立主题（`Scheme D+`），不强制套用本规范的 `8px / 6px / 4px` 圆角与三产品色；但两者**共用**：
  1. `160ms cubic-bezier(0.16, 1, 0.3, 1)` 精密交互动效节奏与 `prefers-reduced-motion` 降级策略；
  2. `font-mono` + `tabular-nums` 数值对齐纪律与 `1px hairlineGrid` 结构化网格思想；
  3. WCAG 2.1 AA 对比度及表单/键盘无障碍基线（如 `3:1+` 控件边框与真实 `<label for>` 绑定）。

---

## 6. 组件注册表与场景选型矩阵（什么地方用什么组件）

为彻底消除跨应用重复造轮子与样式漂移，`@idp/ui` 维护权威组件注册表 [`packages/ui/registry.json`](../../packages/ui/registry.json)，并通过自动化构建输出标准 `shadcn/registry-item` 静态产物至 [`docs/brand/registry/`](./registry/)。

### 6.1 场景 → 唯一注册组件选型矩阵

开发者在 `apps/portal`、`apps/admin` 及外部兄弟项目落地页面时，**必须**按以下唯一映射选型：

| 业务场景 | 唯一推荐 `@idp/ui` 组件 | 注册项（`registry`） | 标准用法与属性契约 | 禁止反模式（Anti-patterns） |
| --- | --- | --- | --- | --- |
| **全屏工作台壳层**（控制台 / 账户中心） | `AppShell`、`AppSidebar`、`AppTopbar`、`AppNavGroup`、`AppNavItem` | `app-shell` | 固定 `236px` 桌面侧栏 + `54px` 顶栏 + `2.5px` `--primary` 左侧激活条；`< 1024px` 自动切换移动端抽屉菜单 | 严禁用窄居中卡片（如 `max-w-xl mx-auto`）冒充完整应用壳层；严禁在业务应用内复制第二套侧栏/顶栏骨架 |
| **页面 / 区块一级标题栏** | `SectionHeader` | `primitives` | 扁平标题 + 简要说明 + `1px` 底部分割线 + 右侧单行操作按钮区 | 严禁给页面主标题套渐变 Banner 或额外圆角外框 |
| **KPI 指标网格 / 配置摘要矩阵** | `HairlineGrid` + `MetadataRow` | `primitives` | `gap-px bg-border rounded-lg border` 承载等分指标格；数值必须加 `font-mono tabular-nums` | 严禁在 `8px` 面板内再嵌套多个 `rounded-lg` / `rounded-xl` 带阴影独立小卡片（禁止套娃） |
| **分组设置面板 / 账户与治理原子面板** | `Card` / `<section>` + `PanelHeader` + 内容区（或内部 `divide-y` 列表） | `atoms` / `primitives` | 严格三段式：`p-0 overflow-hidden rounded-lg border border-border bg-card` + `PanelHeader`（`--surface-header` + `1px` 底边）+ 内容区 | 严禁在管理台与账户中心数据/配置面板使用裸 `CardHeader` 替代 `PanelHeader`；严禁使用半透明 `bg-muted/*`（如 `bg-muted/20` / `bg-muted/30` / `bg-muted/40`）替代标准 L3 表面 `bg-[var(--surface-header)]`；严禁使用 `rounded-xl` |
| **紧凑分段筛选 / 视图切换** | `SegmentedTabs` | `primitives` | `1px divide-x` 紧贴式单行分段器，可选数字计数 `count`（自动等宽对齐） | 严禁使用松散多行药丸按钮（Pill）堆砌筛选栏 |
| **内容型多标签页切换** | `Tabs`、`TabsList`、`TabsTrigger`、`TabsContent` | `tabs` | 基于 Radix Tabs，用于表单分组或详情子视图切换，保留完整键盘方向键导航 | 严禁在 `apps/*` 直接 `import @radix-ui/react-tabs` 自行二次封装 |
| **行内状态展示 / 轻量标签** | `StatusText`、`Badge`、`MetadataRow` | `primitives` / `atoms` | `StatusText` 强制“语义图标 + 文本”（`nominal` / `warning` / `danger` / `neutral`）；静态键值行用 `MetadataRow`（`·` 分隔） | 严禁仅靠颜色区分状态；严禁硬编码 `text-emerald-*` / `text-amber-*`；严禁把静态元数据塞进一排彩色胶囊 |
| **高危破坏性确认弹窗** | `AlertDialog`（普通破坏性操作） / `StepUpModal`（需 TOTP 二次验证） | `alert-dialog` / `primitives` | 基于 Radix `AlertDialog`，操作按钮明确使用 `variant="destructive"`；涉及权限/密钥/删除租户等高危流必须走 `StepUpModal` | 严禁使用原生 `window.confirm()`；严禁直接 `import @radix-ui/react-alert-dialog` |
| **常规表单 / 信息模态框** | `Dialog`（复杂交互） / `Modal`（轻量聚焦确认） | `dialog` / `primitives` | 统一 `8px` 圆角、L3 铭牌顶条、键盘 `Esc` 关闭与焦点陷阱 | 严禁直接 `import @radix-ui/react-dialog` 另建弹窗原语 |
| **侧边抽屉详情 / 辅助编辑流** | `Sheet`（`SheetContent`、`SheetHeader` 等） | `sheet` | 用于列表行详情、审计日志载荷、配置预览或移动端导航抽屉，保留上下文不跳页 | 严禁自己手写 `fixed inset-y-0 right-0` 覆盖层而丢失焦点管理和遮罩无障碍属性 |
| **上下文操作菜单 / 账户下拉** | `DropdownMenu` | `dropdown-menu` | 承载表格行更多操作、顶栏账户菜单、主题切换等；遵循 `8px` 面板与 `6px` 选项圆角 | 严禁直接 `import @radix-ui/react-dropdown-menu` |
| **结构化数据表格** | `Table`、`TableHeader`、`TableBody`、`TableRow`、`TableHead`、`TableCell` | `table` | L3 表头（`bg-[var(--surface-header)]`）+ L2 数据行，ID/时间/数量列配 `font-mono tabular-nums` | 严禁手写无边框/无滚动容器的裸 `<table>` 导致窄屏横向撑爆页面；严禁用半透明 `bg-muted/*` 替代标准 L3 表头 `bg-[var(--surface-header)]` |
| **表单输入、选择、开关与提示** | `Label`、`Input`、`Textarea`、`Select`、`Switch`、`Checkbox`、`Button`、`Tooltip`、`Separator` | `atoms` / `select` / `switch` / `checkbox` / `textarea` / `tooltip` / `separator` | 真实 `<Label htmlFor>` 绑定；控件边框强制 `--border-input`（`≥ 3:1`）；桌面同行控件统一 `40px` 等高；移动端 `min-h-[44px]` + `text-[16px]` | 严禁仅用 `placeholder` 代替 `<Label>`；严禁用 `--border-hairline` 做输入框边框；严禁把 `Switch` 替代提交按钮或直接 `import @radix-ui/react-(switch\|select\|checkbox\|tooltip\|separator)` |
| **品牌标识与项目名组合锁标** | `BrandMark`、`BrandLogo`（及向后兼容别名 `BandAuthMark`、`BandAuthLogo`） | `brand-mark` | 通过 `sub="api" \| "auth" \| "feed"` 参数化渲染：`BrandMark` 在 `≥ 32px` 渲染「上彩底向上凹入反白 `band` + 下舱子模块」双舱母版、`< 32px` 自动切换「上彩凹顶 V 楣 + 几何微标」简化母版；`BrandLogo` 渲染「左图形母版 + 右正式项目名 `Band API` / `Band Auth` / `Band Feed`（`Band` 跟随品牌主色）」零重复字组合锁标 | 严禁在业务组件内手写内联 SVG、使用旧版下彩上白倒置语序或凸出方向反向、用 `*.api.band` 域名替代正式项目名字标或在 `< 32px` 强缩含文字徽章 |
| **空态、错误重试与加载态** | `BrandPageLoader`（全屏首屏）、`StatePanel`（区块加载/空态/错误）、`Skeleton`（细粒度骨架） | `brand-loader` / `primitives` / `skeleton` | 全屏路由/认证切换用 `BrandPageLoader`（默认 `150ms` 延迟防闪屏）；列表与面板用 `StatePanel` 提供明确引导或原地重试按钮 | 严禁白屏无反馈、纯文本“无数据”无引导，或滥用大面积全屏旋转菊花遮挡局部刷新 |

### 6.2 组件工程红线（由 CI 门禁自动校验）

1. **禁止应用层绕过 `@idp/ui` 私自封装已注册原语**：`apps/portal/src/**` 与 `apps/admin/src/**` 严禁直接 `import` `@radix-ui/react-(alert-dialog|dialog|dropdown-menu|separator|switch|tabs|tooltip)`，所有 Radix 原语统一由 `packages/ui` 收拢并维护一致圆角、边框与焦点环。
2. **禁止无意义前缀**：`@idp/ui` 导出组件名一律保持语义简洁（如 `Button`、`Dialog`、`AppShell`），严禁出现 `Ui*` 前缀。
3. **禁止旧硬编码样式与半透明 `bg-muted/*` 回潮**：严禁在 `apps/portal/src/**` 与 `apps/admin/src/**` 中写入 `text-emerald-*`、`text-amber-*`、`rounded-xl` 及半透明 `bg-muted/*`；状态色统一使用 `--status-success` / `--status-warning` / `--status-danger` 或 `StatusText`，面板圆角统一使用 `rounded-lg`（`8px`），L3 铭牌顶条、表头、静音底块与代码预览底色统一使用 `bg-[var(--surface-header)]` 或语义表面变量。
4. **管理台与账户中心数据/配置面板统一使用 `PanelHeader`**：管理台二级模块（`apps/admin/src/modules/**`，已由 CI 门禁强制拦截）与账户中心数据/配置面板**严禁使用裸 `CardHeader`**，统一改用 `@idp/ui` 的 `PanelHeader` 承接 L3 铭牌顶条；仅登录、授权确认、邮箱验证、账户选择等非工作台居中流程卡片可保留轻量 `CardHeader`。
5. **全覆盖注册**：`packages/ui/src/index.ts` 导出的每一个组件模块都必须在 `packages/ui/registry.json` 中有对应条目，并生成最新静态分发 JSON。

---

## 7. 跨项目零拆仓接入指南

本仓库同时扮演 `api.band` 家族的**规范源**与**组件源**，无需为设计系统单独拆分维护仓库，即可优雅服务同仓应用与外部兄弟站点。

### 7.1 同 Monorepo 项目接入（`apps/portal`、`apps/admin` 等）

1. **依赖声明**：在应用 `package.json` 中通过 workspace 协议引用 `@idp/ui`：
   ```json
   {
     "dependencies": {
       "@idp/ui": "workspace:*"
     }
   }
   ```
2. **挂载主题与品牌标识**：
   - 在应用全局入口 CSS 中引入 `@import "@idp/ui/theme.css";`；
   - 在 `index.html` 的根 `<html>` 标签上声明所属子品牌（如 `<html lang="zh-CN" data-brand="auth">`），暗黑模式通过根元素切换 `.dark` 类即可生效。
3. **直接按名导入组件**：
   ```tsx
   import { AppShell, PanelHeader, HairlineGrid, StatusText, Button, Dialog } from "@idp/ui";
   ```
4. **独立前端拆仓兼容**：仓库内置 `node scripts/export-frontend-workspace.mjs --dry-run` 门禁，确保 `packages/ui` 与 `@band-auth/react` 的 CSS 完全自包含（不跨界 `@import` 仓外路径），可随时无痛导出为纯前端独立工作区。

### 7.2 外部兄弟项目接入（如 `feed`、`api` 主站）

外部独立仓库无需依赖本 Monorepo 的 workspace，直接消费静态生成的标准 `shadcn/registry-item` 分发文件 [`docs/brand/registry/`](./registry/)：

1. **通过 `shadcn` CLI 拉取基础 Token 与组件**（将 `docs/brand/registry/` 通过静态托管或 Git Raw 地址暴露为 `<REGISTRY_BASE_URL>`）：
   ```bash
   # 1) 首次接入：拉取权威 Token 与主题变量
   npx shadcn@latest add <REGISTRY_BASE_URL>/api-band-tokens.json

   # 2) 按需拉取任意注册组件（自动解析 registryDependencies 与 npm dependencies）
   npx shadcn@latest add <REGISTRY_BASE_URL>/app-shell.json
   npx shadcn@latest add <REGISTRY_BASE_URL>/primitives.json
   npx shadcn@latest add <REGISTRY_BASE_URL>/brand-mark.json
   ```
2. **在消费项目的 `components.json` 中配置命名空间（可选，推荐）**：
   ```json
   {
     "registries": {
       "@api-band": "<REGISTRY_BASE_URL>/{name}.json"
     }
   }
   ```
   配置后即可直接运行 `npx shadcn@latest add @api-band/primitives` 或读取 `<REGISTRY_BASE_URL>/index.json` 检索全量可用组件与适用场景元数据（`meta.scenarios` / `meta.antiPatterns`）。
3. **离线 / 本地同机多仓同步**：
   - 兄弟项目亦可直接读取本仓 `docs/brand/tokens.css` 与 `docs/brand/registry/<name>.json` 落盘同步，并在消费项目根 `<html>` 设置对应 `data-brand="feed"` 或 `data-brand="api"`，即可自动切换至专属主色同时继承全部 WCAG AA 中性表面与组件纪律。

### 7.3 Token 单一真源维护与自动化门禁流程

所有设计变量与组件变更遵循**单一真源 → 自动同步 → 门禁校验**闭环：

| 操作场景 | 标准命令 | 作用说明 |
| --- | --- | --- |
| 修改权威设计 Token | 编辑 [`docs/brand/tokens.css`](./tokens.css) 后运行 `pnpm run tokens:sync` | 自动将 `:root`、`.dark` 与全部 `[data-brand]` 变量块同步写入 `packages/ui/src/theme.css` 与 `sdks/react/src/styles/band-auth.css` 的 `/* @design-tokens:start */ ... /* @design-tokens:end */` 受管区块（SDK 侧自动映射为 `.band-auth` / `.dark .band-auth` 并保留 `--idp-*` 白标 fallback 通道） |
| 新增或更新 `@idp/ui` 组件 | 更新组件源码与 `packages/ui/registry.json` 后运行 `pnpm run registry:build` | 读取 `packages/ui/registry.json` 与真实源码，生成标准 `shadcn/registry-item` JSON 至 `docs/brand/registry/<name>.json` 与总索引 `docs/brand/registry/index.json` |
| 提交前 / CI 全量门禁校验 | `pnpm run check:ui-registry`（已串联至根级 `pnpm run verify`） | 依次执行六项门禁校验：① `registry.json` Schema、文件路径与 `index.ts` 导出全覆盖校验；② `build-ui-registry.mjs --check` 静态产物零漂移校验；③ `sync-design-tokens.mjs --check` Token 零漂移校验；④ 扫描 `apps/portal/src` 与 `apps/admin/src` 拦截直引已注册 Radix 包；⑤ 拦截 `text-emerald-*` / `text-amber-*` / `rounded-xl` / `bg-muted/*` 样式回潮；⑥ 扫描 `apps/admin/src/modules/**` 拦截旧 `CardHeader` 混用（统一改用 `@idp/ui` 的 `PanelHeader`） |
