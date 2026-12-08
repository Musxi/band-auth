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
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

interface OAuthErrorResolution {
  summary: string;
  guidance: string;
}

const OAUTH_ERROR_EXPLANATIONS: Record<string, OAuthErrorResolution> = {
  invalid_redirect: {
    summary: "回调地址无效或未在应用白名单中配置",
    guidance:
      "发起登录的应用提供了无效的回调地址。请联系应用管理员核对应用的回调地址（Redirect URI）白名单配置，或回到原应用重新发起登录。",
  },
  invalid_redirect_uri: {
    summary: "回调地址（Redirect URI）校验未通过",
    guidance:
      "请求中的 redirect_uri 与应用登记的回调地址不匹配。请联系应用管理员确认协议、域名和路径完全一致后重试。",
  },
  invalid_client: {
    summary: "应用标识无效或尚未启用",
    guidance:
      "未能识别发起本次认证请求的应用（client_id 无效或已停用）。请确认应用配置无误后重新发起登录。",
  },
  unauthorized_client: {
    summary: "当前应用无权执行此授权操作",
    guidance:
      "该应用未被允许使用当前的授权流程或请求类型。请联系应用管理员检查应用权限与授权方式配置。",
  },
  access_denied: {
    summary: "授权请求已被拒绝或取消",
    guidance:
      "你已取消本次授权，或当前账号暂不符合该应用的访问条件。如需继续使用，请返回原应用重新发起登录。",
  },
  invalid_request: {
    summary: "认证请求参数缺失或格式有误",
    guidance:
      "本次认证请求缺少必要参数、参数重复或格式不被支持。请关闭当前异常页面，回到原应用重新发起请求。",
  },
  server_error: {
    summary: "认证服务暂时遇到内部异常",
    guidance:
      "认证服务在处理本次请求时发生内部错误。请稍后返回重试；如果问题持续存在，请联系站点管理员。",
  },
  temporarily_unavailable: {
    summary: "认证服务当前暂时不可用",
    guidance:
      "认证服务当前可能正处于维护或高负载状态。请等待片刻后返回重试。",
  },
};

const FALLBACK_ERROR_RESOLUTION: OAuthErrorResolution = {
  summary: "认证请求未能正常完成",
  guidance:
    "本次登录或授权流程已被中断，可能是由于请求参数无效、链接已过期或应用配置异常。请返回原应用重新发起，或前往登录页继续。",
};

function resolveOAuthError(errorCode: string): OAuthErrorResolution {
  if (!errorCode) return FALLBACK_ERROR_RESOLUTION;
  return OAUTH_ERROR_EXPLANATIONS[errorCode.toLowerCase()] ?? FALLBACK_ERROR_RESOLUTION;
}

/**
 * 门户认证错误页（/error 与 /t/:tenant/error）：
 * 安全解析并展示 OAuth / Better Auth 重定向携带的 error 与 error_description。
 */
export default function ErrorPage() {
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

  const resolution = resolveOAuthError(errorCode);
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
    <AuthShell title="认证请求无法完成" pageTitle="认证请求异常">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium">{resolution.summary}</CardTitle>
          <CardDescription className="text-xs leading-relaxed">
            请核对下方原因说明后再继续操作。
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
                    错误代码
                  </span>
                  <code className="break-all font-mono text-xs text-foreground">
                    {errorCode}
                  </code>
                </div>
              )}
              {errorDescription && (
                <div className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    详细信息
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
              <span>前往登录页</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-10 w-full"
              onClick={handleGoBack}
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>返回上一页</span>
            </Button>
          </div>
        </CardContent>
      </Card>
    </AuthShell>
  );
}
