import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
} from "lucide-react";

type View = "overview" | "tenants";

const NAV = [
  { key: "overview", label: "总览", icon: LayoutDashboard },
  { key: "tenants", label: "租户管理", icon: Building2 },
  { key: "users", label: "用户管理", icon: Users, disabled: true },
  { key: "sessions", label: "会话与授权", icon: KeyRound, disabled: true },
  { key: "audit", label: "审计日志", icon: ScrollText, disabled: true },
] as const;

function Sidebar({ view, onNavigate }: { view: View; onNavigate: (v: View) => void }) {
  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-border bg-sidebar text-sidebar-foreground">
      <div className="flex h-16 items-center gap-2 border-b border-sidebar-border px-5">
        <ShieldCheck className="size-5 text-primary" />
        <span className="text-base font-medium tracking-tight">Zeph Auth</span>
      </div>
      <nav className="flex-1 space-y-1 p-3">
        {NAV.map((item) => {
          const Icon = item.icon;
          const active = view === item.key;
          const disabled = "disabled" in item && item.disabled;
          return (
            <button
              key={item.key}
              type="button"
              disabled={disabled}
              onClick={() => !disabled && onNavigate(item.key as View)}
              className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors ${
                active
                  ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                  : "hover:bg-sidebar-accent/60 disabled:opacity-40 disabled:cursor-not-allowed"
              }`}
            >
              <Icon className="size-4" />
              {item.label}
              {disabled && <span className="ml-auto text-[10px] text-muted-foreground">待开发</span>}
            </button>
          );
        })}
      </nav>
      <div className="border-t border-sidebar-border p-4 text-xs text-muted-foreground">
        <div>Super Admin</div>
        <div className="mt-1">auth.api.band</div>
      </div>
    </aside>
  );
}

function Header({ title }: { title: string }) {
  return (
    <header className="flex h-16 items-center justify-between border-b border-border bg-background px-6">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <span>管理平台</span>
        <ChevronRight className="size-3.5" />
        <span className="text-foreground font-medium">{title}</span>
      </div>
      <div className="flex items-center gap-3">
        <Badge variant="outline">阶段 1</Badge>
        <div className="flex size-8 items-center justify-center rounded-full bg-primary text-xs text-primary-foreground">
          SA
        </div>
      </div>
    </header>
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
      <div>
        <h1 className="text-xl font-medium tracking-tight">总览</h1>
        <p className="mt-1 text-sm text-muted-foreground">基础服务运行状态与阶段 1 验收口径</p>
      </div>

      <div className="grid grid-cols-4 gap-4">
        <StatCard label="真实租户" value="1" hint="TLPU（阶段 2 接入）" />
        <StatCard label="测试 client" value="2" hint="沙箱 S · 参考 R" />
        <StatCard label="平台用户" value="0" hint="阶段 1 不开放注册" />
        <StatCard label="待核实项" value="1" hint="SP-14 真机续期 POC" />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">交付阶段</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {[
              { name: "阶段 1 · 基础服务", state: "进行中", tone: "default" },
              { name: "阶段 2 · TLPU 接入", state: "待开始", tone: "muted" },
              { name: "阶段 3 · 存量迁移", state: "待开始", tone: "muted" },
            ].map((row) => (
              <div key={row.name} className="flex items-center justify-between border-b border-border pb-2 last:border-0 last:pb-0">
                <span className="text-sm">{row.name}</span>
                <Badge variant={row.tone === "default" ? "default" : "secondary"}>{row.state}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">指标可测状态</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {[
              { name: "M1 封禁传播成功率", stage: "阶段 1 可测（S/R + 压测）" },
              { name: "M2 回执时延 P95", stage: "阶段 1 可测（S/R + 压测）" },
              { name: "邮箱验证完成率", stage: "阶段 2 起（需真实用户）" },
              { name: "跨站 SSO 使用率", stage: "阶段 3 起（≥2 样本）" },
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
          <CardTitle className="text-sm font-medium">技术基线与架构决策</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-x-8 gap-y-2 text-sm">
          {[
            ["认证框架", "Better Auth 1.7.29（npm 依赖，不 fork）"],
            ["差异化落点", "自有插件 + 平台服务 + 自有 UI + 防腐层"],
            ["sub 策略", "默认 pairwise，global 须显式选择"],
            ["会话真相源", "D1（禁用 KV secondary cache）"],
            ["微信登录", "TLPU 本期不开；严格拒登策略保留"],
            ["墓碑保留", "365 天（法务可下调）"],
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

const CLIENTS = [
  { id: "client_sandbox", name: "沙箱租户 S", org: "平台自建", strategy: "pairwise", status: "启用", methods: 1 },
  { id: "client_reference", name: "参考租户 R", org: "平台自建", strategy: "pairwise", status: "启用", methods: 1 },
  { id: "client_tlpu_stg", name: "TLPU（staging）", org: "TLPU", strategy: "pairwise", status: "配置中", methods: 1 },
];

function Tenants() {
  const [query, setQuery] = useState("");
  const filtered = CLIENTS.filter((c) => c.name.includes(query) || c.id.includes(query));
  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-xl font-medium tracking-tight">租户管理</h1>
          <p className="mt-1 text-sm text-muted-foreground">client 配置、登录方式策略与回执状态</p>
        </div>
        <Button size="sm">新建 client</Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input
                className="pl-8"
                placeholder="搜索 client 名称或 ID"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <Badge variant="secondary">{filtered.length} 个 client</Badge>
          </div>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">Client</th>
                  <th className="px-4 py-2.5 font-medium">机构</th>
                  <th className="px-4 py-2.5 font-medium">sub 策略</th>
                  <th className="px-4 py-2.5 font-medium">登录方式</th>
                  <th className="px-4 py-2.5 font-medium">状态</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => (
                  <tr key={c.id} className="border-b border-border last:border-0 hover:bg-muted/30">
                    <td className="px-4 py-3">
                      <div className="font-medium">{c.name}</div>
                      <div className="font-mono text-xs text-muted-foreground">{c.id}</div>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{c.org}</td>
                    <td className="px-4 py-3"><Badge variant="outline">{c.strategy}</Badge></td>
                    <td className="px-4 py-3 tabular-nums">{c.methods} 种</td>
                    <td className="px-4 py-3">
                      <Badge variant={c.status === "启用" ? "default" : "secondary"}>{c.status}</Badge>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button variant="ghost" size="sm">配置</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-6">
            <h2 className="mb-3 text-sm font-medium">client_sandbox · 配置</h2>
            <Tabs defaultValue="login">
              <TabsList>
                <TabsTrigger value="login">登录方式</TabsTrigger>
                <TabsTrigger value="claims">Claims</TabsTrigger>
                <TabsTrigger value="receipt">回执</TabsTrigger>
              </TabsList>
              <TabsContent value="login" className="mt-4">
                <div className="rounded-md border border-border">
                  {[
                    { name: "邮箱 + 密码", detail: "阶段 1 · 邮箱须验证", on: true, locked: false },
                    { name: "用户名 + 密码", detail: "阶段 2 · 须先设密码", on: false, locked: true },
                    { name: "手机号 OTP", detail: "阶段 2 · 受 SP-13 阻塞", on: false, locked: true },
                    { name: "微信扫码", detail: "TLPU 本期不开", on: false, locked: true },
                  ].map((m) => (
                    <div key={m.name} className="flex items-center justify-between border-b border-border px-4 py-3 last:border-0">
                      <div>
                        <div className="text-sm">{m.name}</div>
                        <div className="text-xs text-muted-foreground">{m.detail}</div>
                      </div>
                      <Switch defaultChecked={m.on} disabled={m.locked} aria-label={m.name} />
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-xs text-muted-foreground">
                  平台级总开关由 Super Admin 控制；站点管理员只能改本 client 的租户级开关。至少保留一种可用登录方式。
                </p>
              </TabsContent>
              <TabsContent value="claims" className="mt-4">
                <div className="rounded-md border border-border px-4 py-8 text-center text-sm text-muted-foreground">
                  claim 管理界面待开发（FR-B44）
                </div>
              </TabsContent>
              <TabsContent value="receipt" className="mt-4">
                <div className="rounded-md border border-border px-4 py-8 text-center text-sm text-muted-foreground">
                  back-channel 回执视图待开发（FR-B43）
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
  const navigate = (v: View) => {
    setView(v);
    window.location.hash = v === "overview" ? "" : v;
  };
  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <Sidebar view={view} onNavigate={navigate} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header title={view === "overview" ? "总览" : "租户管理"} />
        <main className="flex-1 p-6">{view === "overview" ? <Overview /> : <Tenants />}</main>
      </div>
    </div>
  );
}
