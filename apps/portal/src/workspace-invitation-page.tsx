import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSession } from "@band-auth/react";
import { AlertCircle, CheckCircle2, LoaderCircle } from "lucide-react";
import { Button, Card, CardContent, CardHeader } from "@idp/ui";
import { AuthShell } from "@/components/auth-shell";
import { getAuthBaseUrl } from "@/lib/auth-api";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";
import { formatPortalMessage } from "@/lib/portal-i18n";
import { usePortalI18n } from "@/lib/use-portal-i18n";

interface AcceptedWorkspace {
  id: string;
  name: string;
  slug: string;
}

const TOKEN_KEY = "workspace-invitation-token";

export default function WorkspaceInvitationPage() {
  const { t } = usePortalI18n();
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
          payload?.errorDescription || payload?.message || t.workspaceInvitation.invalid,
        );
      }
      if (seq !== requestSeq.current) return;
      window.sessionStorage.removeItem(TOKEN_KEY);
      setToken("");
      setWorkspace(payload.tenant);
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setError(
        err instanceof Error ? err.message : t.workspaceInvitation.acceptFailed,
      );
    } finally {
      if (seq === requestSeq.current) setSubmitting(false);
    }
  }

  const accountUrl = withPortalPrefix(PORTAL_ROUTES.account);

  return (
    <AuthShell
      title={workspace ? t.workspaceInvitation.titleJoined : t.workspaceInvitation.titleInvite}
      pageTitle={t.workspaceInvitation.pageTitle}
      footer={
        <button
          type="button"
          className="underline underline-offset-4 hover:text-foreground"
          onClick={() => safeNavigate(accountUrl)}
        >
          {t.common.backToAccountCenter}
        </button>
      }
    >
      <Card>
        <CardHeader className="pb-3">
          <h2 className="text-sm font-semibold">
            {workspace ? workspace.name : t.workspaceInvitation.confirmIdentity}
          </h2>
          <p className="text-xs text-muted-foreground">
            {workspace
              ? formatPortalMessage(t.workspaceInvitation.joinedDescription, {
                  slug: workspace.slug,
                })
              : t.workspaceInvitation.prompt}
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          {loaded && user && (
            <p className="rounded-md border border-border bg-[var(--surface-header)] px-3 py-2 text-xs">
              {t.workspaceInvitation.currentAccount}
              <strong>{user.email}</strong>
            </p>
          )}
          {loaded && user && !user.emailVerified && !workspace && token && (
            <div role="alert" className="flex items-start gap-2 text-sm text-destructive">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{t.workspaceInvitation.emailVerifyRequired}</span>
            </div>
          )}
          {workspace ? (
            <>
              <div role="status" className="flex items-start gap-2 text-sm text-[var(--status-success)]">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>{t.workspaceInvitation.permissionsActive}</span>
              </div>
              <Button className="w-full" onClick={() => safeNavigate(accountUrl)}>
                {t.common.goToAccountCenter}
              </Button>
            </>
          ) : !token ? (
            <>
              <div role="alert" className="flex items-start gap-2 text-sm text-destructive">
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>{t.workspaceInvitation.missingToken}</span>
              </div>
              <Button variant="outline" className="w-full" onClick={() => safeNavigate(accountUrl)}>
                {t.common.backToAccountCenter}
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
                {submitting
                  ? t.workspaceInvitation.accepting
                  : t.workspaceInvitation.acceptInvitation}
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </AuthShell>
  );
}
