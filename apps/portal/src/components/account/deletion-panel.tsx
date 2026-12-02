import { useState, type FormEvent } from "react";
import { Button, Card, CardContent, CardHeader, Input, Label } from "@idp/ui";
import { Trash2 } from "lucide-react";
import { accountApi, type AccountProfileResponse } from "@/lib/auth-api";
import { formatDateTime, type AccountBanner } from "./types.ts";

export interface DeletionPanelProps {
  profile: AccountProfileResponse;
  deleteBusy: boolean;
  onCancelDeletion: () => Promise<void>;
  onBanner: (banner: AccountBanner | null) => void;
  onReload: () => Promise<void>;
}

export function DeletionPanel({
  profile,
  deleteBusy,
  onCancelDeletion,
  onBanner,
  onReload,
}: DeletionPanelProps) {
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteConfirmChecked, setDeleteConfirmChecked] = useState(false);
  const [requesting, setRequesting] = useState(false);

  async function handleRequestDeletion(e: FormEvent) {
    e.preventDefault();
    onBanner(null);
    if (!deleteConfirmChecked) {
      onBanner({ type: "error", text: "请先勾选确认了解 7 天冷静期与 365 天墓碑保护期规则" });
      return;
    }
    setRequesting(true);
    try {
      const res = await accountApi.requestDeletion(deleteReason.trim());
      setDeleteReason("");
      setDeleteConfirmChecked(false);
      onBanner({
        type: "success",
        text: `已进入 ${res.coolingOffDays} 天注销冷静期（预计删除时间：${formatDateTime(res.scheduledDeleteAt)}），期间可随时撤销。`,
      });
      await onReload();
    } catch (err) {
      onBanner({ type: "error", text: err instanceof Error ? err.message : "申请注销失败" });
    } finally {
      setRequesting(false);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center gap-1.5 text-sm font-medium text-destructive">
          <Trash2 className="size-4" aria-hidden="true" />
          注销账号（冷静期与防复活墓碑）
        </div>
        <p className="text-xs text-muted-foreground">
          提交注销申请后将进入 7 天冷静期；冷静期内可随时撤销。到期后账号将被永久删除，且邮箱/手机号/微信标识将写入 365 天 HMAC 墓碑，防止被他人抢注复活。
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {profile.deletionRequest ? (
          <div className="space-y-3 rounded-md border border-destructive/40 bg-destructive/5 p-4 text-xs">
            <div className="font-medium text-destructive">注销冷静期生效中</div>
            <p className="text-muted-foreground tabular-nums">
              申请时间：{formatDateTime(profile.deletionRequest.requestedAt)}
              <br />
              预计永久删除时间：
              <strong className="text-foreground">
                {formatDateTime(profile.deletionRequest.scheduledDeleteAt)}
              </strong>
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={deleteBusy}
              onClick={() => void onCancelDeletion()}
            >
              {deleteBusy ? "正在撤销…" : "撤销注销申请"}
            </Button>
          </div>
        ) : (
          <form className="space-y-3" onSubmit={handleRequestDeletion}>
            <div className="space-y-1.5">
              <Label htmlFor="deletion-reason">注销原因（可选）</Label>
              <Input
                id="deletion-reason"
                placeholder="例如：不再使用该平台服务"
                maxLength={200}
                value={deleteReason}
                disabled={requesting}
                onChange={(e) => setDeleteReason(e.target.value)}
              />
            </div>
            <label className="flex items-start gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={deleteConfirmChecked}
                onChange={(e) => setDeleteConfirmChecked(e.target.checked)}
              />
              <span>我已知晓：冷静期届满后账号将永久删除且 365 天内原标识符不可重新注册。</span>
            </label>
            <Button type="submit" size="sm" variant="destructive" disabled={requesting}>
              {requesting ? "提交中…" : "申请注销账号（进入冷静期）"}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
