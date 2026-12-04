import { useEffect, useState } from "react";
import { AlertTriangle, LogOut } from "lucide-react";
import { resolveAdminTargetUrl } from "@idp/contracts";
import { Button } from "@idp/ui";
import { getAuthBaseUrl } from "@/lib/auth-api";
import { PORTAL_ROUTES } from "@/lib/routes";

interface SessionImpersonationInfo {
  impersonatedBy: string;
  userEmail?: string;
}

export function ImpersonationBanner() {
  const [info, setInfo] = useState<SessionImpersonationInfo | null>(null);
  const [stopping, setStopping] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(`${getAuthBaseUrl()}/get-session`, { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json().catch(() => null)) as {
          session?: { impersonatedBy?: string | null };
          user?: { email?: string | null };
          extensions?: { impersonatedBy?: string | null };
        } | null;
      })
      .then((data) => {
        if (!active || !data) return;
        const impBy =
          data.session?.impersonatedBy || data.extensions?.impersonatedBy || null;
        if (typeof impBy === "string" && impBy.trim()) {
          setInfo({
            impersonatedBy: impBy,
            userEmail: data.user?.email ?? undefined,
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!info) return null;

  async function handleStop() {
    if (stopping) return;
    setStopping(true);
    try {
      const res = await fetch(`${getAuthBaseUrl()}/platform/admin/stop-impersonating`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as {
          restoredAdminSession?: boolean;
        } | null;
        if (data?.restoredAdminSession) {
          const adminUiOrigin =
            String(import.meta.env?.VITE_ADMIN_UI_ORIGIN ?? "").trim() || getAuthBaseUrl();
          const target = resolveAdminTargetUrl("/users", {
            adminUiOrigin,
            adminBase: PORTAL_ROUTES.adminBase,
            currentOrigin: typeof window !== "undefined" ? window.location.origin : undefined,
          });
          window.location.assign(target);
          return;
        }
      }
      window.location.reload();
    } finally {
      setStopping(false);
    }
  }

  return (
    <div
      role="status"
      data-testid="impersonation-banner"
      className="sticky top-0 z-50 w-full border-b border-destructive/40 bg-destructive px-4 py-2 text-destructive-foreground shadow-sm"
    >
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 max-w-full items-center gap-2 font-medium">
          <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-all">
            正在以管理员受控冒充身份访问（操作管理员 ID：
            <code className="mx-1 break-all rounded bg-black/20 px-1 py-0.5 font-mono">
              {info.impersonatedBy}
            </code>
            {info.userEmail ? `，当前视角用户：${info.userEmail}` : ""}），全部操作将记入审计日志。
          </span>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={stopping}
          onClick={() => void handleStop()}
          className="h-7 shrink-0 text-xs"
        >
          <LogOut className="mr-1 size-3.5" aria-hidden="true" />
          {stopping ? "正在退出冒充…" : "退出冒充并恢复管理员会话"}
        </Button>
      </div>
    </div>
  );
}
