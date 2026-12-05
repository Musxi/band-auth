import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, StatusText } from "@idp/ui";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import type { SiteItem, TenantListItem } from "@/lib/admin-auth";
import { SourceBadge } from "@/modules/tenants/site-policy-tab";

export interface SiteTableCardProps {
  sites: SiteItem[];
  selectedTenant: TenantListItem | null;
  loading: boolean;
  siteQuery: string;
  activeSiteId: string | null;
  onSiteQueryChange: (q: string) => void;
  onOpenSiteDrawer: (siteId: string) => void;
}

export function SiteTableCard({
  sites,
  selectedTenant,
  loading,
  siteQuery,
  activeSiteId,
  onSiteQueryChange,
  onOpenSiteDrawer,
}: SiteTableCardProps) {
  const columns: DataTableColumn<SiteItem>[] = [
    {
      key: "site",
      header: "站点 / 应用标识",
      cell: (row) => (
        <div>
          <div className="font-medium">{row.displayName}</div>
          <div className="font-mono text-xs text-muted-foreground">{row.clientId}</div>
        </div>
      ),
    },
    {
      key: "tenant",
      header: "所属租户",
      cell: (row) => <span className="text-muted-foreground">{row.tenantName}</span>,
    },
    {
      key: "policy",
      header: "标识策略与继承",
      cell: (row) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline">
            {row.subStrategy}/{row.effectivePolicy.subScope}
          </Badge>
          <SourceBadge source={row.effectivePolicy.sources.subScope} />
        </div>
      ),
    },
    {
      key: "status",
      header: "状态",
      cell: (row) => (
        <StatusText
          tone={row.status === "active" ? "nominal" : "danger"}
          label={row.status === "active" ? "运行中" : "已停用"}
        />
      ),
    },
    {
      key: "action",
      header: "操作",
      align: "right",
      cell: (row) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            onOpenSiteDrawer(row.id);
          }}
        >
          查看详情
        </Button>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-medium">
          站点列表（OIDC 应用）
          {selectedTenant ? ` · ${selectedTenant.name}` : ""}
        </CardTitle>
        <CardDescription>
          点击任意站点行打开右侧详情抽屉，在线编辑配置、自定义字段、轮换密钥与身份核验
        </CardDescription>
      </CardHeader>
      <CardContent>
        <DataTable
          columns={columns}
          data={sites}
          rowKey={(r) => r.id}
          searchValue={siteQuery}
          onSearchChange={onSiteQueryChange}
          searchPlaceholder="搜索站点名称、Client ID 或租户…"
          totalLabel={`${sites.length} 个站点`}
          emptyTitle={loading ? "正在加载站点…" : "暂无匹配的站点"}
          emptyDescription="请点击右上角「6 步接入向导」登记新的接入站点。"
          selectedKey={activeSiteId ?? undefined}
          onRowClick={(row) => onOpenSiteDrawer(row.id)}
          footerHint="所有站点默认启用机密客户端、PKCE 安全校验与跨站标识隔离"
          hidePagination
        />
      </CardContent>
    </Card>
  );
}
