import { Button, Input, Label } from "@idp/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export interface CreateTenantDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  slug: string;
  creating: boolean;
  onNameChange: (value: string) => void;
  onSlugChange: (value: string) => void;
  onSubmit: () => void;
}

export function CreateTenantDialog({
  open,
  onOpenChange,
  name,
  slug,
  creating,
  onNameChange,
  onSlugChange,
  onSubmit,
}: CreateTenantDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>新建租户</DialogTitle>
          <DialogDescription>创建新机构租户并自动初始化默认租户策略</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="new-tenant-name">租户名称</Label>
            <Input
              id="new-tenant-name"
              placeholder="例如：北极星大学"
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-tenant-slug">唯一标识（slug）</Label>
            <Input
              id="new-tenant-slug"
              placeholder="例如：polaris-edu"
              value={slug}
              onChange={(e) => onSlugChange(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button disabled={creating} onClick={onSubmit}>
            {creating ? "创建中…" : "确认创建"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
