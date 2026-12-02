import { Label } from "@idp/ui";
import { HighRiskDialog } from "@/components/high-risk-dialog";
import type { PlatformUserItem, TenantListItem } from "@/lib/admin-auth";

export type UserActionDialogState =
  | null
  | { mode: "ban" | "unban" | "impersonate"; user: PlatformUserItem }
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
  return (
    <HighRiskDialog
      open={Boolean(dialogState)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={
        dialogState?.mode === "ban"
          ? `确认全局封禁用户「${dialogState.user.email}」？`
          : dialogState?.mode === "unban"
            ? `确认解除用户「${dialogState.user.email}」的全局封禁？`
            : dialogState?.mode === "impersonate"
              ? `确认启动受控冒充「${dialogState.user.email}」？`
              : dialogState?.mode === "tenant_block"
                ? `确认对用户「${dialogState.user.email}」执行租户级阻断？`
                : `确认解除用户「${dialogState?.user.email ?? ""}」的租户阻断？`
      }
      desc={
        dialogState?.mode === "ban"
          ? "全局封禁将立即清除该用户的全部 D1 会话、撤销访问令牌，并向所有已授权站点发送 account_banned（省略 sid）安全登出事件。"
          : dialogState?.mode === "impersonate"
            ? "受控冒充会话有效期 1 小时，全程顶部显示警示横幅并将所有动作记入审计日志；禁止冒充其他平台管理员，随时可一键退出恢复管理员会话。"
            : dialogState?.mode === "tenant_block"
              ? "租户级阻断仅将该用户在所选租户下标记为 suspended 并向该租户站点广播 tenant_blocked，绝不影响该用户在其他租户的正常访问。"
              : "操作将记入不可篡改的平台审计日志。"
      }
      confirmText={
        dialogState?.mode === "ban"
          ? "确认全局封禁"
          : dialogState?.mode === "unban"
            ? "确认解除封禁"
            : dialogState?.mode === "impersonate"
              ? "确认启动受控冒充"
              : dialogState?.mode === "tenant_block"
                ? "确认租户阻断"
                : "确认解除阻断"
      }
      destructive={dialogState?.mode === "ban" || dialogState?.mode === "tenant_block"}
      stepUpActive={stepUpActive}
      onConfirm={onConfirm}
    >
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
