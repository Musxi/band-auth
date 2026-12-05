import {
  Activity,
  ArrowUpCircle,
  Building2,
  LayoutDashboard,
  ScrollText,
  SlidersHorizontal,
  UserCog,
  Users,
} from "lucide-react";
import type { CommandNavItem } from "@/components/command-menu";
import type { AdminAccessInfo, AdminUser, TenantListItem } from "@/lib/admin-auth";

export type WorkspaceScope = "platform" | { tenantId: string };

export type ModuleKey =
  | "overview"
  | "tenants"
  | "users"
  | "sessions"
  | "policies"
  | "audit"
  | "admins"
  | "upgrades";

export interface NavItem extends CommandNavItem {
  id: ModuleKey;
  icon: typeof LayoutDashboard;
  group: "核心运维" | "安全与治理";
}

export const NAV_ITEMS: readonly NavItem[] = [
  {
    id: "overview",
    label: "总览",
    description: "实时运行指标、协议基线与能力开关总览",
    keywords: "dashboard home 首页 概览",
    icon: LayoutDashboard,
    group: "核心运维",
  },
  {
    id: "tenants",
    label: "租户与站点",
    description: "租户目录、OIDC 站点配置、三层策略与 6 步接入向导",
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
    description: "三层登录策略基线、平台能力总开关与通道状态",
    keywords: "policy channel provider jwks 策略",
    icon: SlidersHorizontal,
    group: "安全与治理",
  },
  {
    id: "audit",
    label: "审计日志",
    description: "只读游标分页不可篡改审计追踪",
    keywords: "audit log 审计 记录",
    icon: ScrollText,
    group: "安全与治理",
  },
  {
    id: "admins",
    label: "管理员与角色",
    description: "平台与租户四层 RBAC 授权及强制 2FA 管理",
    keywords: "admin role rbac 2fa 权限",
    icon: UserCog,
    group: "安全与治理",
  },
  {
    id: "upgrades",
    label: "系统升级",
    description: "Better Auth 一键升级、供应链观察期、8 项校验与双人审批",
    keywords: "upgrade better-auth renovate 升级 回滚",
    icon: ArrowUpCircle,
    group: "安全与治理",
  },
] as const;

export const MODULE_SET = new Set<string>(NAV_ITEMS.map((i) => i.id));
export const PLATFORM_ONLY_MODULES = new Set<ModuleKey>(["policies", "admins", "upgrades"]);

export interface WorkspaceViewMeta {
  isPlatformView: boolean;
  workspaceLabel: string;
  badgeLabel: string;
}

export function getWorkspaceViewMeta(access: AdminAccessInfo): WorkspaceViewMeta {
  if (access.isPlatformAdmin) {
    return {
      isPlatformView: true,
      workspaceLabel: "平台管理台",
      badgeLabel: "平台视图",
    };
  }
  return {
    isPlatformView: false,
    workspaceLabel: "租户工作台",
    badgeLabel: "租户视图",
  };
}

export function resolveVisibleNavItems(access: AdminAccessInfo): readonly NavItem[] {
  const allowed = new Set(access.visibleModules);
  if (allowed.size === 0) return [];
  return NAV_ITEMS.filter((item) => {
    if (!allowed.has(item.id)) return false;
    if (!access.isPlatformAdmin && PLATFORM_ONLY_MODULES.has(item.id)) return false;
    return true;
  });
}

export function resolveWorkspaceNavItems(
  access: AdminAccessInfo,
  workspaceScope: WorkspaceScope,
): readonly NavItem[] {
  const isTenantView = workspaceScope !== "platform";
  const allowed = new Set(access.visibleModules);
  if (allowed.size === 0) return [];

  return NAV_ITEMS.filter((item) => {
    if (!allowed.has(item.id)) return false;
    if ((!access.isPlatformAdmin || isTenantView) && PLATFORM_ONLY_MODULES.has(item.id)) {
      return false;
    }
    return true;
  }).map((item) => {
    if (!isTenantView) return item;
    if (item.id === "overview") {
      return {
        ...item,
        label: "租户总览",
        description: "当前租户的站点状态、接入进度与安全策略概览",
      };
    }
    if (item.id === "tenants") {
      return {
        ...item,
        label: "站点与应用",
        description: "当前租户下的 OIDC 应用、用户池、域名与品牌配置",
      };
    }
    return item;
  });
}

export function readTenantQueryParam(): string | null {
  if (typeof window === "undefined") return null;
  const raw = new URLSearchParams(window.location.search).get("tenant")?.trim();
  return raw ? raw : null;
}

const WORKSPACE_STORAGE_KEY = "band_admin_workspace_tenant";

export function readSavedWorkspaceTenantId(): string | null {
  try {
    const val = window.localStorage.getItem(WORKSPACE_STORAGE_KEY)?.trim();
    return val ? val : null;
  } catch {
    return null;
  }
}

export function writeSavedWorkspaceTenantId(tenantId: string | null): void {
  try {
    if (tenantId) {
      window.localStorage.setItem(WORKSPACE_STORAGE_KEY, tenantId);
    } else {
      window.localStorage.removeItem(WORKSPACE_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export function syncWorkspaceUrl(scope: WorkspaceScope, replace = false): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (scope === "platform" || !scope.tenantId) {
    url.searchParams.delete("tenant");
  } else {
    url.searchParams.set("tenant", scope.tenantId);
  }
  const next = `${url.pathname}${url.search}${url.hash}`;
  const curr = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next !== curr) {
    if (replace) {
      window.history.replaceState({}, "", next);
    } else {
      window.history.pushState({}, "", next);
    }
  }
}

export function resolveInitialWorkspaceScope(
  access: AdminAccessInfo,
  tenantList: readonly TenantListItem[],
): WorkspaceScope {
  const queryTenantId = readTenantQueryParam();
  const hasTenant = (id: string | null): id is string =>
    Boolean(id && tenantList.some((t) => t.id === id));

  if (access.isPlatformAdmin) {
    if (queryTenantId) {
      return hasTenant(queryTenantId) ? { tenantId: queryTenantId } : "platform";
    }
    const savedTenantId = readSavedWorkspaceTenantId();
    return hasTenant(savedTenantId) ? { tenantId: savedTenantId } : "platform";
  }

  if (hasTenant(queryTenantId)) {
    return { tenantId: queryTenantId };
  }
  if (
    queryTenantId &&
    tenantList.length === 0 &&
    access.tenantGrants.some((g) => g.tenantId === queryTenantId)
  ) {
    return { tenantId: queryTenantId };
  }
  return { tenantId: tenantList[0]?.id ?? access.tenantGrants[0]?.tenantId ?? "" };
}

export function resolveWorkspaceName(
  workspaceScope: WorkspaceScope,
  tenants: readonly TenantListItem[],
): string {
  if (workspaceScope === "platform") return "平台全局";
  return tenants.find((t) => t.id === workspaceScope.tenantId)?.name ?? "租户工作台";
}

export function resolveBasePath(): string {
  const base = import.meta.env.BASE_URL || "/admin/";
  return base.endsWith("/") ? base : `${base}/`;
}

export function readInitialModule(): ModuleKey {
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

export function getInitials(user: AdminUser): string {
  const src = (user.name?.trim() || user.email || "AD").toUpperCase();
  return src.slice(0, 2);
}
