import { useMemo, useState } from "react";
import { AuthView } from "@band-auth/react";
import { Button } from "@idp/ui";
import { AuthShell } from "@/components/auth-shell";
import { translateAuthErrorCode } from "@/lib/auth-api";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

/**
 * 门户重置密码页：复用 @band-auth/react <AuthView view="reset-password" />，保留 URL error/token 校验提示。
 */
export default function ResetPasswordPage() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const token = params.get("token")?.trim() ?? "";
  const urlError = params.get("error");
  const [done, setDone] = useState(false);

  const loginPath = withPortalPrefix(PORTAL_ROUTES.login);
  const forgotPasswordPath = withPortalPrefix(PORTAL_ROUTES.forgotPassword);

  return (
    <AuthShell
      title="设置新密码"
      footer={
        <a href={loginPath} className="underline-offset-4 hover:text-foreground hover:underline">
          返回登录页
        </a>
      }
    >
      {urlError ? (
        <div className="space-y-3 rounded-lg border border-border bg-card p-5">
          <div
            role="alert"
            className="rounded-sm border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-xs text-destructive"
          >
            {translateAuthErrorCode(urlError, "重置链接缺少令牌或已失效，请重新申请。")}
          </div>
          <Button className="w-full" onClick={() => safeNavigate(forgotPasswordPath)}>
            重新申请重置链接
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <AuthView
            view="reset-password"
            hideHeader
            token={token}
            onSuccess={() => setDone(true)}
            onViewChange={(nextView) => {
              if (nextView === "sign-in") safeNavigate(loginPath);
            }}
          />
          {(!token || done) && (
            <Button
              className="w-full"
              onClick={() => safeNavigate(done ? loginPath : forgotPasswordPath)}
            >
              {done ? "前往登录" : "重新申请重置链接"}
            </Button>
          )}
        </div>
      )}
    </AuthShell>
  );
}
