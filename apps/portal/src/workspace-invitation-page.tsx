import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSession } from "@band-auth/react";
import { AlertCircle, Building2, CheckCircle2, LoaderCircle } from "lucide-react";
import { Button, Card, CardContent, CardHeader } from "@idp/ui";
import { AuthShell } from "@/components/auth-shell";
import { getAuthBaseUrl } from "@/lib/auth-api";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

interface AcceptedWorkspace {
  id: string;
  name: string;
  slug: string;
}

const TOKEN_KEY = "workspace-invitation-token";

export default function WorkspaceInvitationPage() {
  const { loaded, isAuthenticated, user } = useSession();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [workspace, setWorkspace] = useState<AcceptedWorkspace | null>(null);
  const [token, setToken] = useState(() =>
    typeof window === "undefined" ? "" : window.sessionStorage.getItem(TOKEN_KEY) ?? "",
  );
  const requestSeq = useRef(0);
  const loginUrl = withPortalPrefix(PORTAL_ROUTES.login);
  const returnUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}${window.location.pathname}`
      : withPortalPrefix("/workspace-invitations");

  useLayoutEffect(() => {
    function readLink() {
      const url = new URL(window.location.href);
      const fragment = new URLSearchParams(url.hash.slice(1));
      const raw = fragment.get("token") ?? url.searchParams.get("token");
      // 登录回跳没有令牌，沿用本标签页保存的邀请；显式空令牌则清除旧邀请。
      if (raw === null) return;
      const nextToken = raw.trim();
      requestSeq.current += 1;
      setSubmitting(false);
      setError("");
      setWorkspace(null);
      setToken(nextToken);
      if (nextToken) window.sessionStorage.setItem(TOKEN_KEY, nextToken);
      else window.sessionStorage.removeItem(TOKEN_KEY);

      url.searchParams.delete("token");
      fragment.delete("token");
      url.hash = fragment.toString();
      window.history.replaceState(window.history.state, "", url);
    }

    readLink();
    window.addEventListener("hashchange", readLink);
    window.addEventListener("popstate", readLink);
    return () => {
      requestSeq.current += 1;
      window.removeEventListener("hashchange", readLink);
      window.removeEventListener("popstate", readLink);
    };
  }, []);

  useEffect(() => {
    if (loaded && !isAuthenticated) {
      const sep = loginUrl.includes("?") ? "&" : "?";
      safeNavigate(`${loginUrl}${sep}return_to=${encodeURIComponent(returnUrl)}`);
    }
  }, [isAuthenticated, loaded, loginUrl, returnUrl]);

  async function acceptInvitation() {
    if (!token || submitting) return;
    const seq = ++requestSeq.current;
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch(`${getAuthBaseUrl()}/platform/workspace-invitations/accept`, {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const payload = (await response.json().catch(() => null)) as {
        tenant?: AcceptedWorkspace;
        code?: string;
        message?: string;
        errorDescription?: string;
      } | null;
      if (!response.ok || !payload?.tenant) {
        throw new Error(
          payload?.errorDescription || payload?.message || "邀请无效、已过期或已被处理",
        );
      }
      if (seq !== requestSeq.current) return;
      window.sessionStorage.removeItem(TOKEN_KEY);
      setToken("");
      setWorkspace(payload.tenant);
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setError(err instanceof Error ? err.message : "接受邀请失败，请稍后重试");
    } finally {
      if (seq === requestSeq.current) setSubmitting(false);
    }
  }

  const accountUrl = withPortalPrefix(PORTAL_ROUTES.account);

  return (
    <AuthShell
      title={workspace ? "已加入工作空间" : "工作空间管理员邀请"}
      pageTitle="工作空间邀请"
      icon={<Building2 className="size-5" aria-hidden="true" />}
      footer={
        <button
          type="button"
          className="underline underline-offset-4 hover:text-foreground"
          onClick={() => safeNavigate(accountUrl)}
        >
          返回账号中心
        </button>
      }
    >
      <Card>
        <CardHeader className="pb-3">
          <h2 className="text-sm font-semibold">
            {workspace ? workspace.name : "确认工作空间管理员身份"}
          </h2>
          <p className="text-xs text-muted-foreground">
            {workspace
              ? `你已作为管理员加入工作空间（${workspace.slug}）。`
              : "请使用受邀邮箱登录。接受后，此账号将获得该工作空间的管理员权限。"}
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          {loaded && user && (
            <p className="rounded-md border border-border bg-[var(--surface-header)] px-3 py-2 text-xs">
              当前账号：<strong>{user.email}</strong>
            </p>
          )}
          {loaded && user && !user.emailVerified && !workspace && token && (
            <div role="alert" className="flex items-start gap-2 text-sm text-destructive">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>请先完成此账号的邮箱验证，再回来接受邀请。</span>
            </div>
          )}
          {workspace ? (
            <>
              <div role="status" className="flex items-start gap-2 text-sm text-[var(--status-success)]">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>工作空间管理员权限已生效。</span>
              </div>
              <Button className="w-full" onClick={() => safeNavigate(accountUrl)}>
                前往账号中心
              </Button>
            </>
          ) : !token ? (
            <>
              <div role="alert" className="flex items-start gap-2 text-sm text-destructive">
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>邀请链接缺少安全令牌，请使用管理员重新发送的邀请。</span>
              </div>
              <Button variant="outline" className="w-full" onClick={() => safeNavigate(accountUrl)}>
                返回账号中心
              </Button>
            </>
          ) : (
            <>
              {error && (
                <div role="alert" className="flex items-start gap-2 text-sm text-destructive">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}
              <Button
                className="w-full"
                disabled={!loaded || !isAuthenticated || !user?.emailVerified || submitting}
                onClick={() => void acceptInvitation()}
              >
                {submitting && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
                {submitting ? "正在确认…" : "接受邀请"}
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </AuthShell>
  );
}
