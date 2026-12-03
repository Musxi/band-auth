import { Label } from "@idp/ui";
import { HighRiskDialog } from "@/components/high-risk-dialog";
import type { PlatformUserItem, TenantListItem } from "@/lib/admin-auth";

export type UserActionDialogState =
  | null
  | {
      mode: "ban" | "unban" | "impersonate" | "revoke_all_sessions";
      user: PlatformUserItem;
    }
  | { mode: "tenant_block" | "tenant_unblock"; user: PlatformUserItem };

export function UserActionsDialog({
  dialogState,
  tenants,
  selectedTenantId,
  stepUpActive,
  onClose,
  onSelectTenantId,
  onConfirm,
}: {
  dialogState: UserActionDialogState;
  tenants: TenantListItem[];
  selectedTenantId: string;
  stepUpActive: boolean;
  onClose: () => void;
  onSelectTenantId: (id: string) => void;
  onConfirm: (payload: { reason: string; totpCode?: string }) => Promise<void>;
}) {
  // 根据当前高危操作模式生成标题、影响说明与确认按钮文案
  const title =
    dialogState?.mode === "ban"
      ? `确认全局封禁用户「${dialogState.user.email}」？`
      : dialogState?.mode === "unban"
        ? `确认解除用户「${dialogState.user.email}」的全局封禁？`
        : dialogState?.mode === "impersonate"
          ? `确认启动受控冒充「${dialogState.user.email}」？`
          : dialogState?.mode === "revoke_all_sessions"
            ? `确认踢出用户「${dialogState.user.email}」的全部设备会话？`
            : dialogState?.mode === "tenant_block"
              ? `确认对用户「${dialogState.user.email}」执行租户级阻断？`
              : `确认解除用户「${dialogState?.user.email ?? ""}」的租户阻断？`;

  const desc =
    dialogState?.mode === "ban"
      ? "全局封禁将立即清除该用户的全部 D1 会话、撤销访问令牌，并向所有已授权站点发送 account_banned（省略 sid）安全登出事件。"
      : dialogState?.mode === "impersonate"
        ? "受控冒充会话有效期 1 小时，全程顶部显示警示横幅并将所有动作记入审计日志；禁止冒充其他平台管理员，随时可一键退出恢复管理员会话。"
        : dialogState?.mode === "revoke_all_sessions"
          ? "将立即失效该用户的全部 D1 会话与 OAuth Access Token，并向所有已授权站点派发全站 Back-Channel Logout（省略 sid）登出事件；账号本身保持正常状态，用户需重新登录。此高危操作必须填写原因并完成 TOTP Step-Up 核验。"
          : dialogState?.mode === "tenant_block"
            ? "租户级阻断仅将该用户在所选租户下标记为 suspended 并向该租户站点广播 tenant_blocked，绝不影响该用户在其他租户的正常访问。"
            : "操作将记入不可篡改的平台审计日志。";

  const confirmText =
    dialogState?.mode === "ban"
      ? "确认全局封禁"
      : dialogState?.mode === "unban"
        ? "确认解除封禁"
        : dialogState?.mode === "impersonate"
          ? "确认启动受控冒充"
          : dialogState?.mode === "revoke_all_sessions"
            ? "确认踢出全部设备"
            : dialogState?.mode === "tenant_block"
              ? "确认租户阻断"
              : "确认解除阻断";

  return (
    <HighRiskDialog
      open={Boolean(dialogState)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      desc={desc}
      confirmText={confirmText}
      destructive={
        dialogState?.mode === "ban" ||
        dialogState?.mode === "tenant_block" ||
        dialogState?.mode === "revoke_all_sessions"
      }
      stepUpActive={stepUpActive}
      onConfirm={onConfirm}
    >
      {dialogState?.mode === "revoke_all_sessions" && (
        <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-foreground">
          当前活跃会话数：
          <span className="ml-1 font-mono font-semibold tabular-nums text-destructive">
            {dialogState.user.activeSessions}
          </span>
          <span className="ml-2 text-muted-foreground">
            （同时撤销全部未过期 OAuth Access Token 并广播全站登出）
          </span>
        </div>
      )}
      {(dialogState?.mode === "tenant_block" || dialogState?.mode === "tenant_unblock") && (
        <div className="space-y-1.5">
          <Label htmlFor="block-tenant-select" className="text-xs">
            选择目标租户
          </Label>
          <select
            id="block-tenant-select"
            className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
            value={selectedTenantId}
            onChange={(e) => onSelectTenantId(e.target.value)}
          >
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.slug})
              </option>
            ))}
          </select>
        </div>
      )}
    </HighRiskDialog>
  );
}
