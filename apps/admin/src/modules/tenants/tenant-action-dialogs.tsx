import { Input, Label } from "@idp/ui";
import { HighRiskDialog } from "@/components/high-risk-dialog";
import { adminApi, type SiteDetailResponse, type TenantListItem } from "@/lib/admin-auth";

export type TenantStatusTarget = {
  tenant: TenantListItem;
  nextStatus: "active" | "suspended" | "deleted";
};

export interface TenantActionDialogsProps {
  stepUpActive: boolean;
  rotateOpen: boolean;
  overlapHours: number;
  siteDetail: SiteDetailResponse | null;
  tenantStatusTarget: TenantStatusTarget | null;
  onRotateOpenChange: (open: boolean) => void;
  onOverlapHoursChange: (hours: number) => void;
  onRotated: (res: {
    clientId: string;
    clientSecret: string;
    overlapExpiresAt: string | null;
  }) => void;
  onCloseTenantStatus: () => void;
  onTenantStatusChanged: (tenant: TenantListItem, nextStatus: "active" | "suspended" | "deleted") => Promise<void>;
  onSecurityRefresh: () => void;
}

/**
 * 租户与站点模块的高危二次确认弹窗聚合（密钥轮换 + 租户停用/恢复/归档软删除）。
 */
export function TenantActionDialogs({
  stepUpActive,
  rotateOpen,
  overlapHours,
  siteDetail,
  tenantStatusTarget,
  onRotateOpenChange,
  onOverlapHoursChange,
  onRotated,
  onCloseTenantStatus,
  onTenantStatusChanged,
  onSecurityRefresh,
}: TenantActionDialogsProps) {
  const nextStatus = tenantStatusTarget?.nextStatus;
  const tenantName = tenantStatusTarget?.tenant.name ?? "";

  const statusMeta =
    nextStatus === "deleted"
      ? {
          title: `确认软删除归档租户「${tenantName}」？`,
          desc: "归档软删除属于不可逆高危操作：将同步禁用该租户下所有站点 OAuth Client、标记站点软删除、撤销全部活跃令牌并写入 tenant_deleted 事件。",
          confirmText: "确认归档删除",
          destructive: true,
        }
      : nextStatus === "suspended"
        ? {
            title: `确认停用租户「${tenantName}」？`,
            desc: "停用后将同步禁用该租户下全部 OIDC Client、撤销活跃访问令牌并写入安全事件 Outbox。",
            confirmText: "确认停用租户",
            destructive: true,
          }
        : {
            title: `确认恢复租户「${tenantName}」？`,
            desc: "恢复后未删除站点将立即重新启用，无需重新注册 Client。",
            confirmText: "确认恢复租户",
            destructive: false,
          };

  return (
    <>
      <HighRiskDialog
        open={rotateOpen}
        onOpenChange={onRotateOpenChange}
        title="确认轮换站点 client_secret？"
        desc="将生成全新的高熵 client_secret 并仅显示一次；旧密钥在重叠窗口到期后自动失效。"
        confirmText="确认轮换密钥"
        stepUpActive={stepUpActive}
        onConfirm={async ({ reason, totpCode }) => {
          if (!siteDetail) return;
          const res = await adminApi.rotateSiteSecret(siteDetail.site.id, {
            overlapHours,
            reason,
            totpCode,
          });
          onRotated(res);
          onSecurityRefresh();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="rotate-overlap-hours" className="text-xs">
            新旧密钥重叠窗口（小时，默认 24，0 表示旧密钥立即失效）
          </Label>
          <Input
            id="rotate-overlap-hours"
            type="number"
            min={0}
            max={168}
            value={overlapHours}
            onChange={(e) =>
              onOverlapHoursChange(Math.max(0, Math.min(168, Number(e.target.value) || 0)))
            }
          />
        </div>
      </HighRiskDialog>

      <HighRiskDialog
        open={Boolean(tenantStatusTarget)}
        onOpenChange={(open) => !open && onCloseTenantStatus()}
        title={statusMeta.title}
        desc={statusMeta.desc}
        confirmText={statusMeta.confirmText}
        destructive={statusMeta.destructive}
        stepUpActive={stepUpActive}
        onConfirm={async ({ reason, totpCode }) => {
          if (!tenantStatusTarget) return;
          if (tenantStatusTarget.nextStatus === "deleted" && !reason.trim()) {
            throw new Error("软删除归档租户必须填写操作原因");
          }
          await adminApi.updateTenant(tenantStatusTarget.tenant.id, {
            status: tenantStatusTarget.nextStatus,
            reason: reason.trim(),
            totpCode,
          });
          onSecurityRefresh();
          await onTenantStatusChanged(tenantStatusTarget.tenant, tenantStatusTarget.nextStatus);
        }}
      />
    </>
  );
}
