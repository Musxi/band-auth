import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { MailPlus, RefreshCw } from "lucide-react";
import { Badge, Button, Input, Label, PanelHeader, StatePanel } from "@idp/ui";
import { useAdminSecurity } from "@/components/admin-security-context";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  AdminApiError,
  adminTenantApi,
  type TenantListItem,
  type WorkspaceAdminInvitationItem as Invitation,
} from "@/lib/admin-auth";

const PAGE_SIZE = 20;
const STATUS_LABELS: Record<Invitation["status"], string> = {
  pending: "待接受",
  accepted: "已接受",
  revoked: "已撤销",
  expired: "已过期",
};

type RowAction = { type: "resend" | "revoke" | "reinvite"; invitation: Invitation };
type InvitationAction = { type: "create"; email: string } | RowAction;

const ACTION_TEXT = {
  resend: { title: "重发管理员邀请？", confirm: "确认重发" },
  revoke: { title: "撤销管理员邀请？", confirm: "确认撤销" },
  reinvite: { title: "重新邀请管理员？", confirm: "确认重新邀请" },
};

export function WorkspaceInvitationsPanel({
  tenant,
  canManageTenant,
}: {
  tenant: TenantListItem;
  canManageTenant: boolean;
}) {
  const { requireAdmin2FA, twoFactorEnabled } = useAdminSecurity();
  const canWrite = canManageTenant && (!requireAdmin2FA || twoFactorEnabled);
  const canSend = canWrite && tenant.status === "active";
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState("");
  const [target, setTarget] = useState<RowAction | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ message: string; retryEmail?: string } | null>(null);
  const [notice, setNotice] = useState("");
  const emailRef = useRef<HTMLInputElement>(null);
  const requestSeq = useRef(0);
  const busy = loading || saving;

  const loadInvitations = useCallback(async (pageOffset = 0) => {
    const seq = ++requestSeq.current;
    setOffset(pageOffset);
    setLoading(true);
    setLoadError("");
    try {
      const result = await adminTenantApi.listWorkspaceInvitations(tenant.id, {
        limit: PAGE_SIZE,
        offset: pageOffset,
      });
      if (seq === requestSeq.current) {
        setInvitations(result.invitations);
        setHasMore(result.hasMore ?? false);
      }
    } catch (err) {
      if (seq === requestSeq.current) {
        setLoadError(err instanceof Error ? err.message : "加载邀请记录失败");
      }
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [tenant.id]);

  useEffect(() => {
    void loadInvitations();
    return () => { requestSeq.current += 1; };
  }, [loadInvitations]);

  async function submit(action: InvitationAction) {
    if (busy || !canWrite || (action.type !== "revoke" && !canSend)) return;
    setSaving(true);
    setError(null);
    setNotice("");
    try {
      if (action.type === "create" || action.type === "reinvite") {
        const address = action.type === "create" ? action.email : action.invitation.email;
        await adminTenantApi.createWorkspaceInvitation(tenant.id, { email: address });
        if (action.type === "create") setEmail("");
        setNotice(`已向 ${address} 发送管理员邀请。`);
      } else if (action.type === "resend") {
        const { id, updatedAt } = action.invitation;
        await adminTenantApi.resendWorkspaceInvitation(tenant.id, id, updatedAt);
        setNotice(`已向 ${action.invitation.email} 重发邀请，原链接已失效。`);
      } else {
        const { id, updatedAt } = action.invitation;
        await adminTenantApi.revokeWorkspaceInvitation(tenant.id, id, updatedAt);
        setNotice(`已撤销对 ${action.invitation.email} 的邀请。`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "邀请操作失败，请重试";
      const conflict = err instanceof AdminApiError && err.status === 409;
      setError({
        message: action.type === "create" ? message : `${action.invitation.email}：${message}`,
        retryEmail: !conflict && (action.type === "resend" || action.type === "reinvite")
          ? action.invitation.email
          : undefined,
      });
    } finally {
      setTarget(null);
      setSaving(false);
      // 新邀请和重发会重新排序；即使投递失败，邀请状态也可能已变更。
      void loadInvitations();
    }
  }

  function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const address = email.trim().toLowerCase();
    if (
      address.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(address) ||
      address.endsWith("@no-reply.idp.internal")
    ) {
      setEmailError("请输入可接收邮件的有效邮箱地址。");
      emailRef.current?.focus();
      return;
    }
    setEmailError("");
    void submit({ type: "create", email: address });
  }

  return (
    <section className="overflow-hidden rounded-[8px] border border-border bg-card">
      <PanelHeader
        title={`工作空间管理员邀请 · ${tenant.name}`}
        description="受邀人须已有并验证平台账号，再使用受邀邮箱登录。接受后，即可管理此工作空间及其所有站点。"
        actions={
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void loadInvitations()}>
            <RefreshCw className="size-3.5" aria-hidden="true" />
            刷新邀请
          </Button>
        }
      />
      <div className="space-y-4 p-4">
        {canSend && (
          <form noValidate onSubmit={handleCreate} className="space-y-2">
            <Label htmlFor="workspace-invite-email">受邀人邮箱</Label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                ref={emailRef}
                id="workspace-invite-email"
                name="email"
                type="email"
                required
                autoComplete="off"
                placeholder="name@example.com"
                className="sm:max-w-sm"
                value={email}
                readOnly={saving}
                aria-invalid={Boolean(emailError)}
                aria-describedby={emailError ? "workspace-invite-email-error" : undefined}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setEmailError("");
                  setNotice("");
                  setError(null);
                }}
              />
              <Button type="submit" disabled={busy}>
                <MailPlus className="size-4" aria-hidden="true" />
                {saving && !target ? "发送中…" : "发送邀请"}
              </Button>
            </div>
            {emailError && (
              <p role="alert" id="workspace-invite-email-error" className="text-xs text-destructive">
                {emailError}
              </p>
            )}
          </form>
        )}
        {canWrite && !canSend && (
          <p className="text-xs text-muted-foreground">工作空间未启用，暂时无法发送或重发邀请。</p>
        )}
        <p role="status" className="break-all text-xs text-[var(--status-success)] empty:hidden">
          {notice}
        </p>
        {error && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="break-all text-xs text-destructive">
              {error.message}
            </p>
            {canSend && error.retryEmail && !email && !busy &&
              !invitations.some((item) => item.email === error.retryEmail) && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEmail(error.retryEmail ?? "");
                    setEmailError("");
                    emailRef.current?.focus();
                  }}
                >
                  填入受邀邮箱
                </Button>
              )}
          </div>
        )}
        {loading ? (
          <StatePanel mode="loading" skeletonRows={3} />
        ) : loadError ? (
          <StatePanel
            mode="error"
            title="无法加载邀请记录"
            description={loadError}
            onAction={() => void loadInvitations(offset)}
          />
        ) : invitations.length === 0 ? (
          <StatePanel mode="empty" title="暂无管理员邀请" />
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {invitations.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-all text-sm font-medium">{item.email}</span>
                    <Badge variant={item.status === "pending" ? "default" : "secondary"}>
                      {STATUS_LABELS[item.status]}
                    </Badge>
                  </div>
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {item.acceptedAt
                      ? `接受时间：${new Date(item.acceptedAt).toLocaleString("zh-CN")}`
                      : item.revokedAt
                        ? `撤销时间：${new Date(item.revokedAt).toLocaleString("zh-CN")}`
                        : `过期时间：${new Date(item.expiresAt).toLocaleString("zh-CN")}`}
                  </p>
                </div>
                {canWrite && item.status === "pending" && (
                  <div className="flex gap-2">
                    {canSend && (
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`重发邀请给 ${item.email}`}
                        disabled={busy}
                        onClick={() => setTarget({ type: "resend", invitation: item })}
                      >
                        重发
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-destructive hover:text-destructive"
                      aria-label={`撤销对 ${item.email} 的邀请`}
                      disabled={busy}
                      onClick={() => setTarget({ type: "revoke", invitation: item })}
                    >
                      撤销
                    </Button>
                  </div>
                )}
                {canSend && (item.status === "expired" || item.status === "revoked") && (
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`重新邀请 ${item.email}`}
                    disabled={busy}
                    onClick={() => setTarget({ type: "reinvite", invitation: item })}
                  >
                    重新邀请
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {!loading && !loadError && (offset > 0 || hasMore) && (
          <nav aria-label="管理员邀请分页" className="flex items-center justify-between gap-2">
            <span className="text-xs tabular-nums text-muted-foreground" aria-live="polite">
              第 {offset / PAGE_SIZE + 1} 页
            </span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busy || offset === 0}
                onClick={() => void loadInvitations(offset - PAGE_SIZE)}
              >
                上一页
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !hasMore}
                onClick={() => void loadInvitations(offset + PAGE_SIZE)}
              >
                下一页
              </Button>
            </div>
          </nav>
        )}
      </div>
      <ConfirmDialog
        open={Boolean(target)}
        onOpenChange={(open) => { if (!open && !saving) setTarget(null); }}
        title={target && ACTION_TEXT[target.type].title}
        desc={
          <span className="break-all">
            {target?.type === "revoke"
              ? `撤销后，${target.invitation.email} 将无法通过此邀请加入「${tenant.name}」。`
              : target?.type === "reinvite"
                ? `将向 ${target.invitation.email} 发送新的「${tenant.name}」管理员邀请。`
                : `将向 ${target?.invitation.email} 重发「${tenant.name}」的管理员邀请。生成新链接后，原链接立即失效，即使邮件未送达。`}
          </span>
        }
        destructive={target?.type === "revoke"}
        confirmText={saving ? "处理中…" : target && ACTION_TEXT[target.type].confirm}
        isLoading={saving}
        handleConfirm={() => { if (target) void submit(target); }}
      />
    </section>
  );
}
