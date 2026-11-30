import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  Building2,
  ChevronRight,
  Command as CommandIcon,
  Info,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  UserCog,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CommandMenu, type CommandNavItem } from "@/components/command-menu";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { ThemeSwitch } from "@/components/theme-switch";
import {
  buildAdminLoginUrl,
  fetchAdminSession,
  signOutAdmin,
  type AdminUser,
} from "@/lib/admin-auth";

type ModuleKey =
  | "overview"
  | "tenants"
  | "users"
  | "sessions"
  | "policies"
  | "audit"
  | "admins";

interface NavItem extends CommandNavItem {
  id: ModuleKey;
  icon: typeof LayoutDashboard;
  group: "核心运维" | "安全与治理";
}

const NAV_ITEMS: readonly NavItem[] = [
  {
    id: "overview",
    label: "总览",
    description: "运行状态、协议基线与能力开关总览",
    keywords: "dashboard home 首页 概览",
    icon: LayoutDashboard,
    group: "核心运维",
  },
  {
    id: "tenants",
    label: "租户与站点",
    description: "租户目录、OIDC 站点配置与 6 步接入向导",
    keywords: "tenant site client oauth 应用",
    icon: Building2,
    group: "核心运维",
  },
  {
    id: "users",
    label: "用户管理",
    description: "全局用户池、全局封禁、租户阻断与墓碑记录",
    keywords: "user ban block tombstone 账号",
    icon: Users,
    group: "核心运维",
  },
  {
    id: "sessions",
    label: "会话与回执",
    description: "活跃会话管理、安全事件 Outbox 与退避重投",
    keywords: "session outbox receipt logout 事件",
    icon: Activity,
    group: "核心运维",
  },
  {
    id: "policies",
    label: "平台策略与通道",
    description: "三层登录策略基线、社交/发信通道与 JWKS 轮换",
    keywords: "policy channel provider jwks 策略",
    icon: SlidersHorizontal,
    group: "安全与治理",
  },
  {
    id: "audit",
    label: "审计日志",
    description: "平台与租户后台写操作不可篡改审计追踪",
    keywords: "audit log 审计 记录",
    icon: ScrollText,
    group: "安全与治理",
  },
  {
    id: "admins",
    label: "管理员与角色",
    description: "平台角色、租户角色授权与管理员 2FA 策略",
    keywords: "admin role rbac 2fa 权限",
    icon: UserCog,
    group: "安全与治理",
  },
] as const;

const MODULE_SET = new Set<string>(NAV_ITEMS.map((i) => i.id));

function resolveBasePath(): string {
  const base = import.meta.env.BASE_URL || "/admin/";
  return base.endsWith("/") ? base : `${base}/`;
}

function readInitialModule(): ModuleKey {
  if (typeof window === "undefined") return "overview";
  const base = resolveBasePath();
  const pathname = window.location.pathname;
  if (pathname.startsWith(base)) {
    const seg = pathname.slice(base.length).split("/")[0];
    if (seg && MODULE_SET.has(seg)) return seg as ModuleKey;
  }
  const hash = window.location.hash.replace(/^#\/?/, "");
  if (hash && MODULE_SET.has(hash)) return hash as ModuleKey;
  return "overview";
}

function getInitials(user: AdminUser): string {
  const src = (user.name?.trim() || user.email || "AD").toUpperCase();
  return src.slice(0, 2);
}

// ---------- 租户与站点占位示例结构（P2 接入 /zeph/* 真实数据） ----------

interface DemoSiteRow {
  id: string;
  tenantName: string;
  siteName: string;
  subStrategy: "pairwise";
  status: "待接入 API";
  methods: Record<string, boolean>;
}

const DEMO_SITES: readonly DemoSiteRow[] = [
  {
    id: "site_reference_rp",
    tenantName: "平台自建",
    siteName: "参考 RP（协议验收站点）",
    subStrategy: "pairwise",
    status: "待接入 API",
    methods: { email_password: true, username_password: false, passkey: false, wechat_qr: false },
  },
  {
    id: "site_sandbox_preview",
    tenantName: "示范租户",
    siteName: "沙箱门户（预演）",
    subStrategy: "pairwise",
    status: "待接入 API",
    methods: { email_password: true, username_password: true, passkey: false, wechat_qr: false },
  },
];

function StageNotice({ stage, text }: { stage: string; text: string }) {
  return (
    <div className="flex items-start gap-2.5 rounded-md border border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
      <Info className="mt-0.5 size-4 shrink-0 text-foreground" aria-hidden="true" />
      <span>
        <strong className="font-medium text-foreground">{stage}</strong>：{text}
      </span>
    </div>
  );
}

function StatCard({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardDescription className="text-xs font-medium">{label}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
        <div className="mt-1 text-xs text-muted-foreground">{hint}</div>
      </CardContent>
    </Card>
  );
}

// ---------- 7 个模块视图 ----------

function OverviewModule({ onNavigate }: { onNavigate: (m: ModuleKey) => void }) {
  return (
    <div className="space-y-6">
      <StageNotice
        stage="P1 运行态与后台外壳已就绪"
        text="当前管理台已同域托管于 IdP Worker 并复用平台会话 Cookie；租户、用户、审计等实时写接口将在 P2–P3 接入 /zeph/* 治理 API。"
      />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">总览</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            统一身份平台运行状态、协议安全基线与能力开关概览
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => onNavigate("tenants")}>
          查看租户与站点
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="协议出口" value="OIDC 2.1" hint="仅授权码 + PKCE S256" />
        <StatCard label="会话真相源" value="D1" hint="cookieCache 已关闭，即时生效" />
        <StatCard label="端点网关" value="Allowlist" hint="用户端 client 管理端点已禁用" />
        <StatCard label="管理模块" value="7" hint="支持桌面侧栏与移动抽屉导航" />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">平台化实施进度</CardTitle>
            <CardDescription>按 P1–P6 阶段渐进交付，零 fork 保持上游升级通道</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5 text-sm">
            {[
              { name: "P1 · Cloudflare 运行态、测试栈与后台外壳", state: "当前阶段", active: true },
              { name: "P2 · /zeph/* 治理 API 与 6 步接入向导", state: "下一阶段", active: false },
              { name: "P3 · 账号生命周期、自助中心与 Cron Outbox", state: "规划中", active: false },
              { name: "P4 · 全量登录能力与三层策略强制", state: "规划中", active: false },
              { name: "P5 · 管理/组织/联邦/扩展与全量登记", state: "规划中", active: false },
              { name: "P6 · OIDC Conformance 与生产就绪", state: "规划中", active: false },
            ].map((row) => (
              <div
                key={row.name}
                className="flex items-center justify-between gap-2 border-b border-border pb-2 last:border-0 last:pb-0"
              >
                <span className="truncate">{row.name}</span>
                <Badge variant={row.active ? "default" : "secondary"} className="shrink-0">
                  {row.state}
                </Badge>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">安全与架构硬基线</CardTitle>
            <CardDescription>全阶段由自动化门禁与 workerd 集成测试强制校验</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {[
              ["同域托管", "auth-ui 与 /admin/* 同域托管，零第三方 Cookie"],
              ["防点击劫持", "全页面 X-Frame-Options: DENY + frame-ancestors 'none'"],
              ["Subject 策略", "默认 pairwise 派生，内部 user_id 永不外泄"],
              ["长期令牌禁令", "禁用 offline_access 与 refresh_token 授权类型"],
              ["发信防泄露", "合成邮箱零发信，缺密钥 fail closed"],
              ["升级通道", "官方生成器全开模式产出迁移 SQL，零 patches"],
            ].map(([k, v]) => (
              <div
                key={k}
                className="flex flex-col gap-0.5 border-b border-border py-1.5 last:border-0 sm:flex-row sm:gap-3"
              >
                <span className="w-24 shrink-0 text-muted-foreground">{k}</span>
                <span className="text-foreground">{v}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function TenantsModule() {
  const [query, setQuery] = useState("");
  const [sites, setSites] = useState<DemoSiteRow[]>(() => DEMO_SITES.map((s) => ({ ...s, methods: { ...s.methods } })));
  const [drawerSiteId, setDrawerSiteId] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sites;
    return sites.filter(
      (s) =>
        s.siteName.toLowerCase().includes(q) ||
        s.tenantName.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q),
    );
  }, [query, sites]);

  const activeSite = sites.find((s) => s.id === drawerSiteId) ?? null;

  const columns: DataTableColumn<DemoSiteRow>[] = [
    {
      key: "site",
      header: "站点 / Client",
      cell: (row) => (
        <div>
          <div className="font-medium">{row.siteName}</div>
          <div className="font-mono text-xs text-muted-foreground">{row.id}</div>
        </div>
      ),
    },
    {
      key: "tenant",
      header: "所属租户",
      cell: (row) => <span className="text-muted-foreground">{row.tenantName}</span>,
    },
    {
      key: "strategy",
      header: "sub 策略",
      cell: (row) => <Badge variant="outline">{row.subStrategy}</Badge>,
    },
    {
      key: "status",
      header: "状态",
      cell: (row) => <Badge variant="secondary">{row.status}</Badge>,
    },
    {
      key: "action",
      header: "操作",
      align: "right",
      cell: (row) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            setDrawerSiteId(row.id);
          }}
        >
          查看详情
        </Button>
      ),
    },
  ];

  function toggleMethod(siteId: string, key: string, next: boolean) {
    setSites((prev) =>
      prev.map((s) => {
        if (s.id !== siteId) return s;
        const enabledCount = Object.values(s.methods).filter(Boolean).length;
        if (!next && enabledCount <= 1) {
          setNotice("每个站点至少保留一种可用登录方式，不能关闭最后一项。");
          return s;
        }
        setNotice("");
        return { ...s, methods: { ...s.methods, [key]: next } };
      }),
    );
  }

  return (
    <div className="space-y-6">
      <StageNotice
        stage="P2 接入预览"
        text="以下表格展示后台外壳的 DataTable、详情 Sheet 与二次确认 ConfirmDialog 交互；实时租户 CRUD 与 6 步接入向导将在 P2 接入 /zeph/tenants 与 /zeph/sites。"
      />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">租户与站点</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            管理多租户目录、OIDC 客户端凭据、redirect URI 白名单与站点级登录策略
          </p>
        </div>
        <Button
          size="sm"
          onClick={() => {
            setReason("");
            setConfirmOpen(true);
          }}
        >
          6 步接入向导（P2）
        </Button>
      </div>

      {notice && (
        <div
          role="status"
          className="rounded-md border border-border bg-muted/50 px-4 py-2.5 text-xs text-foreground"
        >
          {notice}
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium">站点列表</CardTitle>
          <CardDescription>点击任意行可打开右侧详情抽屉查看站点策略外壳</CardDescription>
        </CardHeader>
        <CardContent>
          <DataTable
            columns={columns}
            data={filtered}
            rowKey={(r) => r.id}
            searchValue={query}
            onSearchChange={setQuery}
            searchPlaceholder="搜索站点名称、Client ID 或租户..."
            totalLabel={`${filtered.length} 个示例站点`}
            emptyTitle="未找到匹配的站点"
            emptyDescription="请尝试调整搜索关键词，或在 P2 接入 API 后通过 6 步向导创建新站点。"
            selectedKey={drawerSiteId ?? undefined}
            onRowClick={(row) => setDrawerSiteId(row.id)}
            footerHint="P2 上线后支持游标分页与按租户筛选"
          />
        </CardContent>
      </Card>

      <Sheet open={Boolean(activeSite)} onOpenChange={(open) => !open && setDrawerSiteId(null)}>
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>{activeSite?.siteName ?? "站点详情"}</SheetTitle>
            <SheetDescription>
              Client ID: <span className="font-mono">{activeSite?.id}</span>
            </SheetDescription>
          </SheetHeader>
          {activeSite && (
            <div className="flex-1 space-y-4 overflow-y-auto px-4">
              <div className="rounded-md border border-border p-3 text-xs space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">所属租户</span>
                  <span className="font-medium">{activeSite.tenantName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Subject 策略</span>
                  <Badge variant="outline">{activeSite.subStrategy}</Badge>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">PKCE 强制</span>
                  <span>S256（不可关闭）</span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground">登录方式预览（本地外壳）</div>
                <div className="rounded-md border border-border">
                  {[
                    { key: "email_password", label: "邮箱 + 密码", available: true },
                    { key: "username_password", label: "用户名 + 密码", available: true },
                    { key: "passkey", label: "Passkey（P4 接入）", available: false },
                    { key: "wechat_qr", label: "微信扫码（P4 接入）", available: false },
                  ].map((item) => (
                    <div
                      key={item.key}
                      className="flex items-center justify-between border-b border-border px-3 py-2.5 text-sm last:border-0"
                    >
                      <span>{item.label}</span>
                      <Switch
                        checked={Boolean(activeSite.methods[item.key])}
                        disabled={!item.available}
                        aria-label={item.label}
                        onCheckedChange={(v) => toggleMethod(activeSite.id, item.key, v)}
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
          <SheetFooter>
            <Button variant="outline" onClick={() => setDrawerSiteId(null)}>
              关闭
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="高危操作确认交互示例"
        desc="P2 起创建/停用站点、轮换 client_secret 等敏感操作均需通过此确认弹窗并写入不可篡改审计日志。"
        confirmText="知道了"
        handleConfirm={() => {
          setConfirmOpen(false);
          setNotice(
            reason.trim()
              ? `已演练二次确认交互（填写原因：${reason.trim()}）。P2 接入 API 后将真实落库并记审计。`
              : "已演练二次确认交互。P2 接入 API 后将真实落库并记审计。",
          );
        }}
      >
        <div className="space-y-1.5">
          <label htmlFor="demo-reason" className="text-xs font-medium text-foreground">
            操作原因（可选演练）
          </label>
          <Input
            id="demo-reason"
            placeholder="例如：为新业务站点发起接入预演"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      </ConfirmDialog>
    </div>
  );
}

function UsersModule() {
  const [query, setQuery] = useState("");
  return (
    <div className="space-y-6">
      <StageNotice
        stage="P3 接入目标"
        text="本模块将在 P3 接入全局用户检索、全局封禁 vs 租户阻断区分操作，以及 365 天防复活墓碑记录查询。"
      />
      <div>
        <h1 className="text-xl font-semibold tracking-tight">用户管理</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          全局用户池检索、租户成员关系查看、全局封禁与租户级阻断
        </p>
      </div>
      <Card>
        <CardContent className="pt-6">
          <DataTable
            columns={[
              { key: "user", header: "用户", cell: () => null },
              { key: "email", header: "邮箱状态", cell: () => null },
              { key: "tenants", header: "已授权租户", cell: () => null },
              { key: "status", header: "状态", cell: () => null },
              { key: "actions", header: "操作", align: "right", cell: () => null },
            ]}
            data={[]}
            rowKey={() => ""}
            searchValue={query}
            onSearchChange={setQuery}
            searchPlaceholder="按邮箱、用户名或 pairwise sub 检索..."
            totalLabel="0 条记录"
            emptyTitle="暂未接入实时用户列表接口"
            emptyDescription="P3 接通用户管理 API 后，可在此执行全局封禁（触发全站 back-channel logout）与单租户阻断，并可查阅注销冷静期和墓碑记录。"
            footerHint="支持游标分页与状态筛选"
          />
        </CardContent>
      </Card>
    </div>
  );
}

function SessionsModule() {
  const [query, setQuery] = useState("");
  return (
    <div className="space-y-6">
      <StageNotice
        stage="P3 接入目标"
        text="本模块将在 P3 接通 D1 活跃会话管理与 scheduled() Cron 安全事件 Outbox 投递监控，支持死信队列人工重投。"
      />
      <div>
        <h1 className="text-xl font-semibold tracking-tight">会话与事件回执</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          监控平台实时会话、强制下线及多站点 Back-Channel Logout 回执状态
        </p>
      </div>
      <Tabs defaultValue="outbox">
        <TabsList>
          <TabsTrigger value="outbox">安全事件 Outbox 与回执</TabsTrigger>
          <TabsTrigger value="sessions">活跃会话</TabsTrigger>
        </TabsList>
        <TabsContent value="outbox" className="mt-4">
          <Card>
            <CardContent className="pt-6">
              <DataTable
                columns={[
                  { key: "event", header: "事件类型", cell: () => null },
                  { key: "client", header: "目标站点", cell: () => null },
                  { key: "attempts", header: "重试次数", cell: () => null },
                  { key: "status", header: "投递状态", cell: () => null },
                  { key: "latency", header: "回执时延", align: "right", cell: () => null },
                ]}
                data={[]}
                rowKey={() => ""}
                searchValue={query}
                onSearchChange={setQuery}
                searchPlaceholder="按站点或事件 ID 过滤..."
                totalLabel="0 条事件"
                emptyTitle="当前无待投递或死信事件"
                emptyDescription="P3 启用 Cron（0 → 1m → 5m → 25m 退避重试）后，所有封禁、改密与撤销事件将在此实时展示并支持人工重投。"
                footerHint="遵循 url-guard SSRF 防护与 redirect: manual 策略"
              />
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="sessions" className="mt-4">
          <Card>
            <CardContent className="pt-6">
              <DataTable
                columns={[
                  { key: "sid", header: "会话 ID", cell: () => null },
                  { key: "user", header: "所属用户", cell: () => null },
                  { key: "ip", header: "来源 IP", cell: () => null },
                  { key: "expires", header: "过期时间", cell: () => null },
                  { key: "op", header: "操作", align: "right", cell: () => null },
                ]}
                data={[]}
                rowKey={() => ""}
                emptyTitle="活跃会话列表将在 P3 接入"
                emptyDescription="强制撤销单会话或全部会话后将立即在 D1 生效并向关联站点推送 logout token。"
              />
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function PoliciesModule() {
  return (
    <div className="space-y-6">
      <StageNotice
        stage="P2 / P4 接入目标"
        text="能力开关框架（capabilities.ts）已在 P1 落地；平台/租户/站点三层策略在线读写与各登录通道密钥状态页将在 P2 与 P4 接通。"
      />
      <div>
        <h1 className="text-xl font-semibold tracking-tight">平台策略与通道</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          三层登录策略继承基线、平台级能力总开关、外部发信/社交通道状态与 JWKS 密钥管理
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">P1 已就绪的平台能力开关</CardTitle>
            <CardDescription>关闭任意能力后对应插件不注册且网关返回 404，迁移 SQL 保持全开一致</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5 text-sm">
            {[
              { name: "emailPassword", desc: "邮箱 + 密码登录与重置", state: "默认开启" },
              { name: "emailVerification", desc: "注册强制邮箱验证", state: "默认开启" },
              { name: "multiSession", desc: "多账号会话（select_account）", state: "默认开启" },
              { name: "jwt", desc: "非对称 ID Token 签名与 /jwks", state: "默认开启" },
              { name: "oauthProvider", desc: "OIDC 授权服务器（仅 authorization_code）", state: "默认开启" },
              { name: "zephGovernance", desc: "/zeph/* 平台治理扩展", state: "默认开启" },
            ].map((c) => (
              <div
                key={c.name}
                className="flex items-center justify-between gap-2 border-b border-border pb-2 last:border-0 last:pb-0"
              >
                <div className="min-w-0">
                  <div className="font-mono text-xs font-medium">{c.name}</div>
                  <div className="text-xs text-muted-foreground">{c.desc}</div>
                </div>
                <Badge variant="outline" className="shrink-0">{c.state}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">外部通道配置状态</CardTitle>
            <CardDescription>未配置生产凭据前保持安全关闭，容器测试使用 Mock 适配器</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5 text-sm">
            {[
              { name: "Resend 事务发信", status: "需 RESEND_API_KEY（未配 fail closed）" },
              { name: "社交登录（9 Provider）", status: "P4 接入，按凭据启用" },
              { name: "微信扫码登录", status: "P4 接入，缺 unionid 默认拒登" },
              { name: "短信 OTP 通道", status: "P4 接入，含冷却与日量熔断" },
              { name: "Turnstile 人机校验", status: "P4 接入，保护公开端点" },
              { name: "JWKS 密钥轮换", status: "P4 接入，新旧 kid 平滑过渡" },
            ].map((ch) => (
              <div
                key={ch.name}
                className="flex items-center justify-between gap-2 border-b border-border pb-2 last:border-0 last:pb-0"
              >
                <span className="truncate font-medium">{ch.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{ch.status}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function AuditModule() {
  const [query, setQuery] = useState("");
  return (
    <div className="space-y-6">
      <StageNotice
        stage="P2 接入目标"
        text="P2 将新增 cidAuditLog 表（经官方生成器产出），自动记录所有后台写操作且严禁记录明文密钥。"
      />
      <div>
        <h1 className="text-xl font-semibold tracking-tight">审计日志</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          追溯所有租户创建、密钥轮换、策略变更、封禁与角色授权操作
        </p>
      </div>
      <Card>
        <CardContent className="pt-6">
          <DataTable
            columns={[
              { key: "time", header: "时间", cell: () => null },
              { key: "actor", header: "操作人", cell: () => null },
              { key: "action", header: "动作", cell: () => null },
              { key: "target", header: "对象", cell: () => null },
              { key: "result", header: "结果", align: "right", cell: () => null },
            ]}
            data={[]}
            rowKey={() => ""}
            searchValue={query}
            onSearchChange={setQuery}
            searchPlaceholder="按操作人、动作类型或目标 ID 过滤..."
            totalLabel="0 条审计"
            emptyTitle="审计日志将在 P2 接入后开始记录"
            emptyDescription="支持游标分页与单页上限约束，确保大批量查询稳定；只读角色 auditor 可查阅全量审计但不可执行写操作。"
            footerHint="脱敏保障：任何审计记录均不含明文 client_secret 或会话令牌"
          />
        </CardContent>
      </Card>
    </div>
  );
}

function AdminsModule() {
  return (
    <div className="space-y-6">
      <StageNotice
        stage="P2 / P5 接入目标"
        text="P2 将接通平台角色（super_admin / operator / auditor）与租户角色（tenant_admin / site_admin）授权管理，后台写操作强制 2FA step-up 与 Origin 校验。"
      />
      <div>
        <h1 className="text-xl font-semibold tracking-tight">管理员与角色</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          平台级与租户级四层最小权限模型与强认证要求
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {[
          {
            role: "super_admin",
            scope: "平台级",
            desc: "管理平台全局能力开关、租户生命周期、全局封禁、JWKS 轮换与管理员授权；写操作强制 2FA。",
          },
          {
            role: "operator",
            scope: "平台级",
            desc: "日常运维租户接入、事件回执重投与用户支持；无权修改平台安全底线或开启高危降级模式。",
          },
          {
            role: "auditor",
            scope: "平台级（只读）",
            desc: "全量只读查看租户配置、事件回执与审计日志；任何写操作直接返回 403。",
          },
          {
            role: "tenant_admin / site_admin",
            scope: "租户 / 站点复合键隔离",
            desc: "仅能管理被授权的 tenantId / siteId 范围内的站点配置与租户阻断，跨租户或跨站点访问一律 403。",
          },
        ].map((item) => (
          <Card key={item.role}>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="font-mono text-sm">{item.role}</CardTitle>
                <Badge variant="secondary">{item.scope}</Badge>
              </div>
            </CardHeader>
            <CardContent className="text-xs leading-relaxed text-muted-foreground">
              {item.desc}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

// ---------- 导航栏内容（桌面侧栏与移动端 Sheet 共用） ----------

function SidebarNavContent({
  activeModule,
  user,
  onSelect,
}: {
  activeModule: ModuleKey;
  user: AdminUser;
  onSelect: (m: ModuleKey) => void;
}) {
  const groups: readonly ("核心运维" | "安全与治理")[] = ["核心运维", "安全与治理"];

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center gap-2 border-b border-sidebar-border px-4">
        <ShieldCheck className="size-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold tracking-tight">Zeph Auth</div>
          <div className="truncate text-[11px] text-muted-foreground">统一身份管理台</div>
        </div>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto p-3" aria-label="后台主导航">
        {groups.map((group) => (
          <div key={group} className="space-y-1">
            <div className="px-2.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              {group}
            </div>
            {NAV_ITEMS.filter((item) => item.group === group).map((item) => {
              const Icon = item.icon;
              const isActive = activeModule === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => onSelect(item.id)}
                  className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors ${
                    isActive
                      ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                      : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"
                  }`}
                >
                  <Icon className="size-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="border-t border-sidebar-border p-3 text-xs">
        <div className="truncate font-medium text-foreground">{user.name || "已登录管理员"}</div>
        <div className="truncate text-muted-foreground">{user.email}</div>
      </div>
    </div>
  );
}

// ---------- 主应用外壳 ----------

export default function App() {
  const [authState, setAuthState] = useState<
    | { status: "loading" }
    | { status: "redirecting"; loginUrl: string }
    | { status: "error"; message: string }
    | { status: "authenticated"; user: AdminUser }
  >({ status: "loading" });

  const [activeModule, setActiveModule] = useState<ModuleKey>(readInitialModule);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");

  async function checkSession() {
    setAuthState({ status: "loading" });
    const result = await fetchAdminSession();
    if (result.status === "authenticated") {
      setAuthState({ status: "authenticated", user: result.user });
      return;
    }
    if (result.status === "unauthenticated") {
      const loginUrl = buildAdminLoginUrl();
      setAuthState({ status: "redirecting", loginUrl });
      window.location.replace(loginUrl);
      return;
    }
    setAuthState({ status: "error", message: result.message });
  }

  useEffect(() => {
    void checkSession();
  }, []);

  useEffect(() => {
    const onPopState = () => setActiveModule(readInitialModule());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const currentNav = NAV_ITEMS.find((item) => item.id === activeModule) ?? NAV_ITEMS[0];

  useEffect(() => {
    document.title = `${currentNav.label} · Zeph Auth 管理平台`;
  }, [currentNav.label]);

  function navigate(next: ModuleKey) {
    setActiveModule(next);
    setMobileDrawerOpen(false);
    const base = resolveBasePath();
    const targetPath = next === "overview" ? base : `${base}${next}`;
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, "", targetPath);
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    setSignOutError("");
    const ok = await signOutAdmin();
    setSigningOut(false);
    if (!ok) {
      setSignOutError("退出登录失败，当前平台会话可能仍然有效，请重试。");
      return;
    }
    setSignOutConfirmOpen(false);
    window.location.replace(buildAdminLoginUrl());
  }

  if (authState.status === "loading") {
    return (
      <div className="flex min-h-svh items-center justify-center bg-background p-6">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
              正在验证平台会话
            </CardTitle>
            <CardDescription>正在核验同源身份会话，请稍候…</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (authState.status === "redirecting") {
    return (
      <div className="flex min-h-svh items-center justify-center bg-background p-6">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="size-4 text-primary" aria-hidden="true" />
              需要登录管理平台
            </CardTitle>
            <CardDescription>检测到当前未登录，正在跳转至平台登录页…</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild className="w-full">
              <a href={authState.loginUrl}>前往登录</a>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (authState.status === "error") {
    return (
      <div className="flex min-h-svh items-center justify-center bg-background p-6">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-destructive">
              <ShieldAlert className="size-4" aria-hidden="true" />
              无法验证登录状态
            </CardTitle>
            <CardDescription>{authState.message}</CardDescription>
          </CardHeader>
          <CardContent className="flex gap-2">
            <Button onClick={() => void checkSession()} className="flex-1">
              重试
            </Button>
            <Button variant="outline" asChild>
              <a href={buildAdminLoginUrl()}>前往登录</a>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { user } = authState;

  return (
    <div className="flex min-h-svh w-full bg-background text-foreground">
      {/* 桌面端固定侧栏 */}
      <aside className="sticky top-0 hidden h-svh w-60 shrink-0 border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:block">
        <SidebarNavContent activeModule={activeModule} user={user} onSelect={navigate} />
      </aside>

      {/* 移动端导航抽屉（Sheet） */}
      <Sheet open={mobileDrawerOpen} onOpenChange={setMobileDrawerOpen}>
        <SheetContent side="left" className="w-64 p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>导航菜单</SheetTitle>
            <SheetDescription>切换 Zeph Auth 后台管理模块</SheetDescription>
          </SheetHeader>
          <SidebarNavContent activeModule={activeModule} user={user} onSelect={navigate} />
        </SheetContent>
      </Sheet>

      {/* 主内容区 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-border bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:px-6">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <Button
              variant="outline"
              size="icon"
              aria-label="打开导航菜单"
              className="size-8 shrink-0 lg:hidden"
              onClick={() => setMobileDrawerOpen(true)}
            >
              <Menu className="size-4" />
            </Button>
            <span className="hidden text-muted-foreground sm:inline">管理平台</span>
            <ChevronRight className="hidden size-3.5 text-muted-foreground sm:inline" aria-hidden="true" />
            <span className="truncate font-medium text-foreground">{currentNav.label}</span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <Button
              variant="outline"
              size="sm"
              aria-label="打开快捷命令面板"
              onClick={() => setCommandOpen(true)}
              className="h-8 gap-2 px-2.5 text-xs text-muted-foreground"
            >
              <CommandIcon className="size-3.5" aria-hidden="true" />
              <span className="hidden md:inline">快捷跳转…</span>
              <kbd className="hidden rounded border border-border bg-muted px-1 text-[10px] font-mono sm:inline">
                ⌘K
              </kbd>
            </Button>

            <ThemeSwitch />

            <Separator orientation="vertical" className="mx-0.5 h-5" />

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="管理员账号菜单"
                  className="h-8 gap-2 px-1.5"
                >
                  <span className="flex size-7 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground">
                    {getInitials(user)}
                  </span>
                  <span className="hidden max-w-[140px] truncate text-xs font-medium md:inline">
                    {user.name || user.email}
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="font-normal">
                  <div className="flex flex-col space-y-1">
                    <p className="truncate text-sm font-medium">{user.name || "平台管理员"}</p>
                    <p className="truncate text-xs text-muted-foreground">{user.email}</p>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <a href="/">返回用户端首页</a>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => setSignOutConfirmOpen(true)}
                  className="text-destructive focus:text-destructive"
                >
                  <LogOut className="mr-2 size-4" aria-hidden="true" />
                  退出登录
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
          {activeModule === "overview" && <OverviewModule onNavigate={navigate} />}
          {activeModule === "tenants" && <TenantsModule />}
          {activeModule === "users" && <UsersModule />}
          {activeModule === "sessions" && <SessionsModule />}
          {activeModule === "policies" && <PoliciesModule />}
          {activeModule === "audit" && <AuditModule />}
          {activeModule === "admins" && <AdminsModule />}
        </main>
      </div>

      <CommandMenu
        open={commandOpen}
        onOpenChange={setCommandOpen}
        navItems={NAV_ITEMS}
        onSelectNav={(id) => {
          if (MODULE_SET.has(id)) navigate(id as ModuleKey);
        }}
      />

      <ConfirmDialog
        open={signOutConfirmOpen}
        onOpenChange={(open) => {
          setSignOutConfirmOpen(open);
          if (!open) setSignOutError("");
        }}
        title="确认退出管理台？"
        desc="退出后将清除当前浏览器的平台会话，需要重新验证身份才能进入管理台。"
        confirmText={signingOut ? "正在退出…" : "确认退出"}
        destructive
        isLoading={signingOut}
        handleConfirm={() => void handleSignOut()}
      >
        {signOutError && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {signOutError}
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
