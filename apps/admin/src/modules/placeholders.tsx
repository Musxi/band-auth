import { useState } from "react";
import { Info } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable } from "@/components/data-table";

function StageBanner({ stage, text }: { stage: string; text: string }) {
  return (
    <div className="flex items-start gap-2.5 rounded-md border border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
      <Info className="mt-0.5 size-4 shrink-0 text-foreground" aria-hidden="true" />
      <span>
        <strong className="font-medium text-foreground">{stage}</strong>：{text}
      </span>
    </div>
  );
}

export function UsersModule() {
  const [query, setQuery] = useState("");
  return (
    <div className="space-y-6">
      <StageBanner
        stage="P3 接入目标"
        text="站点级脱敏用户列表与盲匹配已在「租户与站点」详情抽屉中接通真实 API；全局用户池封禁、冷静期注销与 365 天多标识符墓碑管理将在 P3 接入。"
      />
      <div>
        <h1 className="text-xl font-semibold tracking-tight">用户管理</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          全局用户池检索、租户成员关系查看、全局封禁与租户级阻断
        </p>
      </div>
      <Card>
        <CardContent className="pt-6">
          <DataTable
            columns={[
              { key: "user", header: "用户", cell: () => null },
              { key: "email", header: "邮箱状态", cell: () => null },
              { key: "tenants", header: "已授权租户", cell: () => null },
              { key: "status", header: "状态", cell: () => null },
              { key: "actions", header: "操作", align: "right", cell: () => null },
            ]}
            data={[]}
            rowKey={() => ""}
            searchValue={query}
            onSearchChange={setQuery}
            searchPlaceholder="按邮箱、用户名或 pairwise sub 检索..."
            totalLabel="0 条记录"
            emptyTitle="全局用户管理写接口将在 P3 接入"
            emptyDescription="P3 接通全局封禁与墓碑流程后，可在此执行全站 back-channel 扩散与冷静期恢复。"
            footerHint="站点级盲匹配与脱敏用户视图可在「租户与站点 → 站点详情」使用"
          />
        </CardContent>
      </Card>
    </div>
  );
}

export function SessionsModule() {
  const [query, setQuery] = useState("");
  return (
    <div className="space-y-6">
      <StageBanner
        stage="P3 接入目标"
        text="租户/站点停用时已自动写入 cidEventOutbox 安全事件；Cron 定时退避投递（0 → 1m → 5m → 25m）与死信队列人工重投将在 P3 接通。"
      />
      <div>
        <h1 className="text-xl font-semibold tracking-tight">会话与事件回执</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          监控平台实时会话、强制下线及多站点 Back-Channel Logout 回执状态
        </p>
      </div>
      <Tabs defaultValue="outbox">
        <TabsList>
          <TabsTrigger value="outbox">安全事件 Outbox 与回执</TabsTrigger>
          <TabsTrigger value="sessions">活跃会话</TabsTrigger>
        </TabsList>
        <TabsContent value="outbox" className="mt-4">
          <Card>
            <CardContent className="pt-6">
              <DataTable
                columns={[
                  { key: "event", header: "事件类型", cell: () => null },
                  { key: "client", header: "目标站点", cell: () => null },
                  { key: "attempts", header: "重试次数", cell: () => null },
                  { key: "status", header: "投递状态", cell: () => null },
                  { key: "latency", header: "回执时延", align: "right", cell: () => null },
                ]}
                data={[]}
                rowKey={() => ""}
                searchValue={query}
                onSearchChange={setQuery}
                searchPlaceholder="按站点或事件 ID 过滤..."
                totalLabel="0 条事件"
                emptyTitle="Outbox 投递调度器将在 P3 启用"
                emptyDescription="P3 启用 Workers scheduled() Cron 投递后，所有封禁、停用与改密事件回执将在此实时展示。"
                footerHint="遵循 url-guard SSRF 防护与 redirect: manual 策略"
              />
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="sessions" className="mt-4">
          <Card>
            <CardContent className="pt-6">
              <DataTable
                columns={[
                  { key: "sid", header: "会话 ID", cell: () => null },
                  { key: "user", header: "所属用户", cell: () => null },
                  { key: "ip", header: "来源 IP", cell: () => null },
                  { key: "expires", header: "过期时间", cell: () => null },
                  { key: "op", header: "操作", align: "right", cell: () => null },
                ]}
                data={[]}
                rowKey={() => ""}
                emptyTitle="活跃会话列表将在 P3 接入"
                emptyDescription="强制撤销单会话或全部会话后将立即在 D1 生效并向关联站点推送 logout token。"
              />
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
