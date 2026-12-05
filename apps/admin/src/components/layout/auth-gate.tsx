import { Loader2, ShieldAlert } from "lucide-react";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@idp/ui";
import { buildAdminLoginUrl, resolvePortalAccountUrl, type AdminMeResponse } from "@/lib/admin-auth";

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
  if (authState.status === "loading" || authState.status === "redirecting") {
    return (
      <div className="flex min-h-svh items-center justify-center bg-background">
        <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label="正在加载" />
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
              : `当前账号 ${me.user.email} 未被授予任何平台、租户或站点管理员角色，无法进入管理控制台。`}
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
            <a href={resolvePortalAccountUrl()}>前往个人账号中心</a>
          </Button>
          <Button variant="destructive" onClick={onSignOut}>
            退出登录
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
