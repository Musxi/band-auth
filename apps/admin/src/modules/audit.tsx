import { AuditLogViewer } from "@band-auth/react/admin";

/**
 * 安全审计日志模块：保留平台页头，复用 @band-auth/react/admin <AuditLogViewer />
 * 提供游标分页、多维度筛选、详情快照抽屉与防公式注入的 JSON / CSV 导出。
 */
export function AuditModule() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">审计日志</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          只读安全审计轨迹（支持按关键字、结果、动作、操作者与租户服务端筛选，游标分页与 JSON/CSV 安全导出）
        </p>
      </div>

      <AuditLogViewer />
    </div>
  );
}
