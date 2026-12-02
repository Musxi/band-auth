import { KeyRound, ShieldAlert, ShieldCheck } from "lucide-react";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@idp/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { buildAdminLoginUrl, resolvePortalHomeUrl, type AdminMeResponse } from "@/lib/admin-auth";

export type AuthState =
  | { status: "loading" }
  | { status: "redirecting"; loginUrl: string }
  | { status: "error"; message: string }
  | { status: "authenticated"; me: AdminMeResponse };

export function AuthGate({
  authState,
  impersonatedBy,
  stoppingImpersonation,
  onRetry,
  onStopImpersonating,
  onSignOut,
}: {
  authState: AuthState;
  impersonatedBy: string | null;
  stoppingImpersonation: boolean;
  onRetry: () => void;
  onStopImpersonating: () => void;
  onSignOut: () => void;
}) {
  if (authState.status === "loading") {
    return (
      <div className="flex min-h-svh items-center justify-center bg-background p-6">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
              正在验证平台会话与角色权限
            </CardTitle>
            <CardDescription>正在核验身份会话与 RBAC 授权，请稍候…</CardDescription>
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
            <Button onClick={onRetry} className="flex-1">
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

  const { me } = authState;
  return (
    <div className="flex min-h-svh items-center justify-center bg-background p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-destructive">
            <ShieldAlert className="size-4" aria-hidden="true" />
            无后台管理权限（403）
          </CardTitle>
          <CardDescription>
            {impersonatedBy
              ? `当前正以受控冒充身份（目标用户 ${me.user.email}，原操作管理员 ID：${impersonatedBy}）访问；请先退出冒充或前往用户端自助中心。`
              : `当前账号 ${me.user.email} 未被授予任何平台、租户或站点管理员角色，无法进入统一身份管理台。`}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {impersonatedBy && (
            <Button
              data-testid="admin-impersonation-stop"
              onClick={onStopImpersonating}
              disabled={stoppingImpersonation}
              className="w-full"
            >
              {stoppingImpersonation ? "正在恢复管理员会话…" : "退出冒充并恢复管理员会话"}
            </Button>
          )}
          <Button variant="outline" asChild className="flex-1">
            <a href={resolvePortalHomeUrl()}>返回用户端首页</a>
          </Button>
          <Button variant="destructive" onClick={onSignOut}>
            退出登录
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
