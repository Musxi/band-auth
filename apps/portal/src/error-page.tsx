import { useMemo } from "react";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@idp/ui";
import { AlertCircle, ArrowLeft, LogIn } from "lucide-react";
import { AuthShell } from "@/components/auth-shell";
import type { PortalOAuthErrorResolution } from "@/lib/portal-i18n";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";
import { usePortalI18n } from "@/lib/use-portal-i18n";

function resolveOAuthError(
  errorCode: string,
  errorPage: {
    fallback: PortalOAuthErrorResolution;
    oauth: Record<string, PortalOAuthErrorResolution>;
  },
): PortalOAuthErrorResolution {
  if (!errorCode) return errorPage.fallback;
  return errorPage.oauth[errorCode.toLowerCase()] ?? errorPage.fallback;
}

/**
 * 门户认证错误页（/error 与 /t/:tenant/error）：
 * 安全解析并展示 OAuth / Better Auth 重定向携带的 error 与 error_description。
 */
export default function ErrorPage() {
  const { t } = usePortalI18n();
  const { errorCode, errorDescription } = useMemo(() => {
    if (typeof window === "undefined") {
      return { errorCode: "", errorDescription: "" };
    }
    const params = new URLSearchParams(window.location.search);
    return {
      errorCode: params.get("error")?.trim() ?? "",
      errorDescription: params.get("error_description")?.trim() ?? "",
    };
  }, []);

  const resolution = resolveOAuthError(errorCode, t.errorPage);
  const loginUrl = withPortalPrefix(PORTAL_ROUTES.login);

  function handleGoBack() {
    if (typeof window !== "undefined" && window.history.length > 1) {
      try {
        window.history.back();
        return;
      } catch {
        // 浏览器阻止历史回退时回落到登录页
      }
    }
    safeNavigate(loginUrl);
  }

  return (
    <AuthShell title={t.errorPage.title} pageTitle={t.errorPage.pageTitle}>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium">{resolution.summary}</CardTitle>
          <CardDescription className="text-xs leading-relaxed">
            {t.errorPage.intro}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div
            role="alert"
            aria-live="polite"
            className="flex items-start gap-2.5 rounded-[6px] border border-[var(--status-danger)]/30 bg-[var(--status-danger-soft)] px-3 py-3 text-xs leading-relaxed text-[var(--status-danger)]"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{resolution.guidance}</span>
          </div>

          {(errorCode || errorDescription) && (
            <div className="space-y-2 rounded-[6px] border border-border bg-[var(--surface-header)] px-3 py-2.5">
              {errorCode && (
                <div className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {t.errorPage.errorCodeLabel}
                  </span>
                  <code className="break-all font-mono text-xs text-foreground">
                    {errorCode}
                  </code>
                </div>
              )}
              {errorDescription && (
                <div className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {t.errorPage.detailsLabel}
                  </span>
                  <p className="break-all font-mono text-xs leading-relaxed text-muted-foreground">
                    {errorDescription}
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="space-y-2 pt-1">
            <Button
              type="button"
              className="min-h-10 w-full"
              onClick={() => safeNavigate(loginUrl)}
            >
              <LogIn className="size-4" aria-hidden="true" />
              <span>{t.errorPage.goToLogin}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-10 w-full"
              onClick={handleGoBack}
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>{t.errorPage.goBack}</span>
            </Button>
          </div>
        </CardContent>
      </Card>
    </AuthShell>
  );
}
