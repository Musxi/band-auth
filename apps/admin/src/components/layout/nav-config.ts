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
import type { AdminUser } from "@/lib/admin-auth";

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
