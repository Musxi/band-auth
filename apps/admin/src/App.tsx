import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  LayoutDashboard,
  Building2,
  Users,
  KeyRound,
  ScrollText,
  ShieldCheck,
  Search,
  ChevronRight,
  Menu,
  X,
  Info,
} from "lucide-react";

type View = "overview" | "tenants";

interface ClientItem {
  id: string;
  name: string;
  org: string;
  strategy: "pairwise" | "global";
  status: "启用" | "配置中";
  enabledMethods: Record<string, boolean>;
}

const INITIAL_CLIENTS: ClientItem[] = [
  {
    id: "client_sandbox",
    name: "沙箱站点 S",
    org: "平台自建",
    strategy: "pairwise",
    status: "启用",
    enabledMethods: {
      email_password: true,
      username_password: false,
      phone_otp: false,
      wechat_qr: false,
    },
  },
  {
    id: "client_reference",
    name: "参考站点 R",
    org: "平台自建",
    strategy: "pairwise",
    status: "启用",
    enabledMethods: {
      email_password: true,
      username_password: true,
      phone_otp: false,
      wechat_qr: false,
    },
  },
  {
    id: "client_portal_stg",
    name: "合作机构门户（预发布）",
    org: "示范租户",
    strategy: "pairwise",
    status: "配置中",
    enabledMethods: {
      email_password: true,
      username_password: false,
      phone_otp: false,
      wechat_qr: false,
    },
  },
];

const METHOD_META = [
  { key: "email_password", name: "邮箱 + 密码", detail: "需完成邮箱验证", available: true },
  { key: "username_password", name: "用户名 + 密码", detail: "适用于内部账号体系", available: true },
  { key: "phone_otp", name: "手机号 OTP", detail: "需先完成短信通道资质配置", available: false },
  { key: "wechat_qr", name: "微信扫码", detail: "需配置微信开放平台应用", available: false },
] as const;

const NAV = [
  { key: "overview", label: "总览", icon: LayoutDashboard },
  { key: "tenants", label: "租户管理", icon: Building2 },
  { key: "users", label: "用户管理", icon: Users, disabled: true },
  { key: "sessions", label: "会话与授权", icon: KeyRound, disabled: true },
  { key: "audit", label: "审计日志", icon: ScrollText, disabled: true },
] as const;

function Sidebar({
  view,
  mobileOpen,
  onClose,
  onNavigate,
}: {
  view: View;
  mobileOpen: boolean;
  onClose: () => void;
  onNavigate: (v: View) => void;
}) {
  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-60 shrink-0 flex-col border-r border-border bg-sidebar text-sidebar-foreground transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-sidebar-border px-5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-5 text-primary" aria-hidden="true" />
            <span className="text-base font-medium tracking-tight">Zeph Auth</span>
          </div>
          <button
            type="button"
            aria-label="关闭导航菜单"
            onClick={onClose}
            className="rounded-md p-1 text-muted-foreground hover:bg-sidebar-accent lg:hidden"
          >
            <X className="size-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-3" aria-label="主导航">
          {NAV.map((item) => {
            const Icon = item.icon;
            const active = view === item.key;
            const disabled = "disabled" in item && item.disabled;
            return (
              <button
                key={item.key}
                type="button"
                disabled={disabled}
                title={disabled ? "该模块尚未接入后端 API" : undefined}
                onClick={() => {
                  if (!disabled) {
                    onNavigate(item.key as View);
                    onClose();
                  }
                }}
                className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors ${
                  active
                    ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                    : "hover:bg-sidebar-accent/60 disabled:cursor-not-allowed disabled:text-muted-foreground"
                }`}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
                {disabled && (
                  <span className="ml-auto shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                    待开放
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-sidebar-border p-4 text-xs text-muted-foreground">
          <div className="font-medium text-foreground">Super Admin（演示角色）</div>
          <div className="mt-1">auth.api.band</div>
        </div>
      </aside>
    </>
  );
}

function Header({ title, onOpenMenu }: { title: string; onOpenMenu: () => void }) {
  return (
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-border bg-background px-4 sm:px-6">
      <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
        <button
          type="button"
          aria-label="打开导航菜单"
          onClick={onOpenMenu}
          className="mr-1 rounded-md border border-border p-1.5 text-foreground hover:bg-muted lg:hidden"
        >
          <Menu className="size-4" />
        </button>
        <span className="hidden sm:inline">管理平台</span>
        <ChevronRight className="hidden size-3.5 sm:inline" aria-hidden="true" />
        <span className="truncate font-medium text-foreground">{title}</span>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <Badge variant="secondary">静态预览</Badge>
        <div
          title="演示管理员账号（未登录实时会话）"
          className="flex size-8 items-center justify-center rounded-full bg-primary text-xs text-primary-foreground"
        >
          SA
        </div>
      </div>
    </header>
  );
}

function PreviewNotice() {
  return (
    <div className="flex items-start gap-2.5 rounded-md border border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
      <Info className="mt-0.5 size-4 shrink-0 text-foreground" aria-hidden="true" />
      <span>
        当前处于<strong className="font-medium text-foreground">前端静态预览模式</strong>
        ：以下租户、指标与开关均为本地示例数据，尚未连接后端治理 API，刷新页面后状态将重置。
      </span>
    </div>
  );
}

function StatCard({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-medium tabular-nums">{value}</div>
        <div className="mt-1 text-xs text-muted-foreground">{hint}</div>
      </CardContent>
    </Card>
  );
}

function Overview() {
  return (
    <div className="space-y-6">
      <PreviewNotice />

      <div>
        <h1 className="text-xl font-medium tracking-tight">总览</h1>
        <p className="mt-1 text-sm text-muted-foreground">统一身份平台运行状态与核心策略基线</p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="接入租户（示例）" value="1" hint="示范机构 · 配置中" />
        <StatCard label="测试应用（示例）" value="2" hint="沙箱 S · 参考 R" />
        <StatCard label="平台用户（示例）" value="0" hint="待接通真实数据源" />
        <StatCard label="协议状态" value="OIDC" hint="仅授权码 + PKCE" />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">接入路线示例</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {[
              { name: "协议与安全底座", state: "已就绪", tone: "default" },
              { name: "账号与邮件闭环", state: "接入中", tone: "default" },
              { name: "租户自助接入向导", state: "规划中", tone: "muted" },
            ].map((row) => (
              <div
                key={row.name}
                className="flex items-center justify-between border-b border-border pb-2 last:border-0 last:pb-0"
              >
                <span className="text-sm">{row.name}</span>
                <Badge variant={row.tone === "default" ? "default" : "secondary"}>{row.state}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">核心可观测指标</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {[
              { name: "安全事件传播成功率", stage: "支持多站点封禁与会话撤销回执追踪" },
              { name: "回执响应时延 P95", stage: "包含退避重试与死信队列状态监控" },
              { name: "邮箱验证完成率", stage: "需真实用户注册流量接入后统计" },
              { name: "跨站单点登录使用率", stage: "多站点授权启用后自动采集" },
            ].map((row) => (
              <div key={row.name}>
                <div className="text-sm">{row.name}</div>
                <div className="text-xs text-muted-foreground">{row.stage}</div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">平台安全与身份架构基线</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-x-8 gap-y-2 text-sm md:grid-cols-2">
          {[
            ["认证协议", "OIDC 授权码 + PKCE（禁用长期离线令牌）"],
            ["身份边界", "全局用户池，平台回答你是谁，租户管理业务授权"],
            ["Subject 策略", "默认 pairwise 派生，内部 user_id 永不外泄"],
            ["会话一致性", "中心数据库实时校验，封禁与退出即时生效"],
            ["账号安全", "强制邮箱验证与至少保留一种可用登录方式"],
            ["注销保护", "已删除身份保留 365 天防复活墓碑记录"],
          ].map(([k, v]) => (
            <div key={k} className="flex gap-3 border-b border-border py-1.5 last:border-0">
              <span className="w-28 shrink-0 text-muted-foreground">{k}</span>
              <span>{v}</span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function Tenants() {
  const [clients, setClients] = useState<ClientItem[]>(INITIAL_CLIENTS);
  const [selectedId, setSelectedId] = useState<string>(INITIAL_CLIENTS[0].id);
  const [query, setQuery] = useState("");
  const [methodWarning, setMethodWarning] = useState("");
  const [createNotice, setCreateNotice] = useState(false);

  const normalizedQuery = query.trim().toLowerCase();
  const filtered = clients.filter(
    (c) =>
      c.name.toLowerCase().includes(normalizedQuery) ||
      c.id.toLowerCase().includes(normalizedQuery) ||
      c.org.toLowerCase().includes(normalizedQuery),
  );

  const selectedClient = clients.find((c) => c.id === selectedId) ?? clients[0];

  function countEnabled(item: ClientItem): number {
    return Object.values(item.enabledMethods).filter(Boolean).length;
  }

  function handleToggleMethod(methodKey: string, nextChecked: boolean) {
    setMethodWarning("");
    if (!nextChecked && countEnabled(selectedClient) <= 1) {
      setMethodWarning("每个应用至少需保留一种可用登录方式，无法关闭最后一项。");
      return;
    }
    setClients((prev) =>
      prev.map((c) =>
        c.id === selectedClient.id
          ? {
              ...c,
              enabledMethods: {
                ...c.enabledMethods,
                [methodKey]: nextChecked,
              },
            }
          : c,
      ),
    );
  }

  return (
    <div className="space-y-6">
      <PreviewNotice />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-medium tracking-tight">租户管理</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            应用接入配置、登录方式策略与事件回执状态
          </p>
        </div>
        <Button size="sm" onClick={() => setCreateNotice((v) => !v)}>
          新建 client
        </Button>
      </div>

      {createNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/40 px-4 py-3 text-xs"
        >
          <span>当前为静态预览模式，无法向后端写入新应用；待管理 API 接入后即可在线创建。</span>
          <Button variant="ghost" size="sm" onClick={() => setCreateNotice(false)}>
            知道了
          </Button>
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1 max-w-sm">
              <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" aria-hidden="true" />
              <Input
                className="pl-8"
                placeholder="搜索 client 名称、ID 或机构"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <Badge variant="secondary">{filtered.length} 个 client</Badge>
          </div>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-left text-xs whitespace-nowrap text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">Client</th>
                  <th className="px-4 py-2.5 font-medium">机构</th>
                  <th className="px-4 py-2.5 font-medium">sub 策略</th>
                  <th className="px-4 py-2.5 font-medium">登录方式</th>
                  <th className="px-4 py-2.5 font-medium">状态</th>
                  <th className="px-4 py-2.5 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-sm text-muted-foreground">
                      <div>未找到匹配的 client</div>
                      {query && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="mt-3"
                          onClick={() => setQuery("")}
                        >
                          清空搜索条件
                        </Button>
                      )}
                    </td>
                  </tr>
                ) : (
                  filtered.map((c) => {
                    const isSelected = c.id === selectedClient.id;
                    return (
                      <tr
                        key={c.id}
                        onClick={() => {
                          setSelectedId(c.id);
                          setMethodWarning("");
                        }}
                        className={`cursor-pointer border-b border-border last:border-0 transition-colors ${
                          isSelected ? "bg-muted/50" : "hover:bg-muted/30"
                        }`}
                      >
                        <td className="px-4 py-3">
                          <div className="font-medium">{c.name}</div>
                          <div className="font-mono text-xs text-muted-foreground">{c.id}</div>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{c.org}</td>
                        <td className="px-4 py-3">
                          <Badge variant="outline">{c.strategy}</Badge>
                        </td>
                        <td className="px-4 py-3 tabular-nums">{countEnabled(c)} 种</td>
                        <td className="px-4 py-3">
                          <Badge variant={c.status === "启用" ? "default" : "secondary"}>
                            {c.status}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            variant={isSelected ? "secondary" : "ghost"}
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedId(c.id);
                              setMethodWarning("");
                            }}
                          >
                            {isSelected ? "当前配置" : "配置"}
                          </Button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-6">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-medium">
                {selectedClient.name}（<span className="font-mono">{selectedClient.id}</span>）· 配置
              </h2>
              <Badge variant="outline">{selectedClient.strategy}</Badge>
            </div>

            <Tabs defaultValue="login">
              <TabsList>
                <TabsTrigger value="login">登录方式</TabsTrigger>
                <TabsTrigger value="claims">Claims 映射</TabsTrigger>
                <TabsTrigger value="receipt">事件回执</TabsTrigger>
              </TabsList>
              <TabsContent value="login" className="mt-4">
                <div className="rounded-md border border-border">
                  {METHOD_META.map((m) => {
                    const checked = Boolean(selectedClient.enabledMethods[m.key]);
                    return (
                      <div
                        key={m.key}
                        className="flex items-center justify-between gap-4 border-b border-border px-4 py-3 last:border-0"
                      >
                        <div>
                          <div className="text-sm">{m.name}</div>
                          <div className="text-xs text-muted-foreground">{m.detail}</div>
                        </div>
                        <Switch
                          checked={checked}
                          disabled={!m.available}
                          onCheckedChange={(next) => handleToggleMethod(m.key, next)}
                          aria-label={m.name}
                        />
                      </div>
                    );
                  })}
                </div>

                {methodWarning && (
                  <div
                    role="alert"
                    className="mt-3 rounded-sm border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                  >
                    {methodWarning}
                  </div>
                )}

                <p className="mt-3 text-xs text-muted-foreground">
                  平台级总开关由超级管理员控制；站点管理员仅可调整当前 client 的租户级策略，且至少保留一种可用登录方式。
                </p>
              </TabsContent>
              <TabsContent value="claims" className="mt-4">
                <div className="rounded-md border border-border px-4 py-8 text-center text-sm text-muted-foreground">
                  Claim 策略配置面板即将开放，支持按站点控制用户信息字段释放范围
                </div>
              </TabsContent>
              <TabsContent value="receipt" className="mt-4">
                <div className="rounded-md border border-border px-4 py-8 text-center text-sm text-muted-foreground">
                  安全事件投递与回执追踪视图即将开放，支持查看重试状态与人工重投
                </div>
              </TabsContent>
            </Tabs>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default function App() {
  const [view, setView] = useState<View>(() =>
    typeof window !== "undefined" && window.location.hash === "#tenants" ? "tenants" : "overview",
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navigate = (v: View) => {
    setView(v);
    window.location.hash = v === "overview" ? "" : v;
  };

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <Sidebar
        view={view}
        mobileOpen={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        onNavigate={navigate}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header
          title={view === "overview" ? "总览" : "租户管理"}
          onOpenMenu={() => setMobileMenuOpen(true)}
        />
        <main className="flex-1 p-4 sm:p-6">{view === "overview" ? <Overview /> : <Tenants />}</main>
      </div>
    </div>
  );
}
