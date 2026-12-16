import type { BandAuthLocale } from "@band-auth/react";

export interface AdminAuthCopy {
  redirecting: string;
  verifying: string;
  errorTitle: string;
  retry: string;
  goToLogin: string;
  forbiddenTitle: string;
  impersonatingDescription: string;
  forbiddenDescription: string;
  restoring: string;
  stopAndRestore: string;
  goToAccountCenter: string;
  signOut: string;
  requestFailedHttp: string;
  sessionCheckFailedHttp: string;
  adminPermissionCheckFailedHttp: string;
  networkError: string;
}

const zhCN: AdminAuthCopy = {
  redirecting: "正在前往登录页",
  verifying: "正在验证管理员会话",
  errorTitle: "无法验证登录状态",
  retry: "重试",
  goToLogin: "前往登录",
  forbiddenTitle: "无后台管理权限（403）",
  impersonatingDescription:
    "当前正以受控冒充身份（目标用户 {email}，原操作管理员 ID：{adminId}）访问；请先退出冒充或前往用户端自助中心。",
  forbiddenDescription:
    "当前账号 {email} 未被授予任何平台、租户或站点管理员角色，无法进入管理控制台。",
  restoring: "正在恢复管理员会话…",
  stopAndRestore: "退出冒充并恢复管理员会话",
  goToAccountCenter: "前往个人账号中心",
  signOut: "退出登录",
  requestFailedHttp: "请求失败（HTTP {status}）",
  sessionCheckFailedHttp: "会话状态校验失败（HTTP {status}）",
  adminPermissionCheckFailedHttp: "管理权限校验失败（HTTP {status}）",
  networkError: "无法连接认证服务，请检查网络或服务状态",
};

const enUS: AdminAuthCopy = {
  redirecting: "Redirecting to sign in",
  verifying: "Verifying admin session",
  errorTitle: "Unable to verify sign-in status",
  retry: "Retry",
  goToLogin: "Go to sign in",
  forbiddenTitle: "No admin access (403)",
  impersonatingDescription:
    "You are viewing as a controlled impersonation (target user {email}, acting admin ID: {adminId}). Stop impersonation first or go to the user account center.",
  forbiddenDescription:
    "Account {email} has not been granted any platform, tenant, or site admin role and cannot access the admin console.",
  restoring: "Restoring admin session…",
  stopAndRestore: "Stop impersonation & restore admin session",
  goToAccountCenter: "Go to personal account center",
  signOut: "Sign out",
  requestFailedHttp: "Request failed (HTTP {status})",
  sessionCheckFailedHttp: "Session check failed (HTTP {status})",
  adminPermissionCheckFailedHttp: "Admin permission check failed (HTTP {status})",
  networkError: "Unable to reach the authentication service. Check your network or service status.",
};

const ADMIN_AUTH_COPY: Record<BandAuthLocale, AdminAuthCopy> = {
  "zh-CN": zhCN,
  "en-US": enUS,
};

export function getAdminAuthCopy(locale: BandAuthLocale = "zh-CN"): AdminAuthCopy {
  return ADMIN_AUTH_COPY[locale] ?? zhCN;
}

export function formatAdminAuthCopy(
  template: string,
  vars: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match,
  );
}
