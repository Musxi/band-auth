import { useEffect, useState } from "react";
import { Plus, RefreshCw, Save, Search } from "lucide-react";
import { Badge, Button, Input, Label } from "@idp/ui";
import { Switch } from "@/components/ui/switch";
import {
  adminApi,
  type SiteClaimDefinitionItem,
  type SiteClaimValueType,
  type SiteDetailResponse,
} from "@/lib/admin-auth";

export interface SiteClaimsTabProps {
  siteDetail: SiteDetailResponse;
  siteUsers: {
    masked: boolean;
    users: Array<{ sub: string; authorizedAt: string; email?: string; claims: Record<string, unknown> }>;
  } | null;
  canDefineClaim: boolean;
  canWriteSites: boolean;
  isSuperAdmin: boolean;
  onRefreshSite: (message: string) => Promise<void> | void;
}

const VALUE_TYPES: SiteClaimValueType[] = ["string", "number", "boolean", "string[]"];

/** 将单个 Claim 值格式化为表单可编辑文本 */
function formatClaimInputValue(def: SiteClaimDefinitionItem, raw: unknown): string {
  if (raw === undefined || raw === null) return def.valueType === "boolean" ? "false" : "";
  if (def.valueType === "string[]") {
    return Array.isArray(raw) ? raw.map((item) => String(item)).join(", ") : String(raw);
  }
  return String(raw);
}

/**
 * 站点自定义 Claim 定义与用户级 Claim 读写面板（FR-B44）。
 */
export function SiteClaimsTab({
  siteDetail,
  siteUsers,
  canDefineClaim,
  canWriteSites,
  isSuperAdmin,
  onRefreshSite,
}: SiteClaimsTabProps) {
  const siteId = siteDetail.site.id;
  const definitions = siteDetail.claimDefinitions;

  // 定义/更新 Claim 表单状态
  const [claimName, setClaimName] = useState("");
  const [valueType, setValueType] = useState<SiteClaimValueType>("string");
  const [maxLength, setMaxLength] = useState(256);
  const [tenantWritable, setTenantWritable] = useState(true);
  const [savingDef, setSavingDef] = useState(false);

  // 按 sub 读取与编辑用户 Claim 状态
  const [targetSub, setTargetSub] = useState("");
  const [loadedSub, setLoadedSub] = useState<string | null>(null);
  const [readingClaims, setReadingClaims] = useState(false);
  const [claimValues, setClaimValues] = useState<Record<string, unknown>>({});
  const [draftInputs, setDraftInputs] = useState<Record<string, string>>({});
  const [savingClaimName, setSavingClaimName] = useState<string | null>(null);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    setTargetSub("");
    setLoadedSub(null);
    setClaimValues({});
    setDraftInputs({});
    setError("");
    setNotice("");
  }, [siteId]);

  useEffect(() => {
    if (!loadedSub) return;
    const nextDrafts: Record<string, string> = {};
    for (const def of definitions) {
      nextDrafts[def.claimName] = formatClaimInputValue(def, claimValues[def.claimName]);
    }
    setDraftInputs(nextDrafts);
  }, [definitions, claimValues, loadedSub]);

  function fillDefinitionForm(def: SiteClaimDefinitionItem) {
    setClaimName(def.claimName);
    setValueType(
      VALUE_TYPES.includes(def.valueType as SiteClaimValueType)
        ? (def.valueType as SiteClaimValueType)
        : "string",
    );
    setMaxLength(def.maxLength);
    setTenantWritable(def.tenantWritable);
    setError("");
    setNotice(`已载入 Claim「${def.claimName}」定义，可直接修改后更新。`);
  }

  async function handleSaveDefinition() {
    const trimmedName = claimName.trim();
    if (!/^[a-z][a-z0-9_]{1,48}$/.test(trimmedName)) {
      setError("claimName 必须为小写字母开头的字母/数字/下划线（2~49 字符）");
      return;
    }
    setSavingDef(true);
    setError("");
    setNotice("");
    try {
      await adminApi.defineSiteClaim(siteId, {
        claimName: trimmedName,
        valueType,
        maxLength: Math.max(1, Math.min(1024, Math.floor(maxLength) || 256)),
        tenantWritable,
      });
      setNotice(`已定义/更新站点 Claim「${trimmedName}」。`);
      await onRefreshSite(`已更新站点自定义 Claim「${trimmedName}」。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存 Claim 定义失败");
    } finally {
      setSavingDef(false);
    }
  }

  async function handleReadUserClaims(subOverride?: string) {
    const sub = (subOverride ?? targetSub).trim();
    if (!sub) {
      setError("请输入或选择目标用户的站点 sub");
      return;
    }
    if (subOverride) setTargetSub(sub);
    setReadingClaims(true);
    setError("");
    setNotice("");
    try {
      const res = await adminApi.readSiteClaims(siteId, sub);
      const nextClaims = res.claims ?? {};
      setLoadedSub(res.sub ?? sub);
      setClaimValues(nextClaims);
      const nextDrafts: Record<string, string> = {};
      for (const def of definitions) {
        nextDrafts[def.claimName] = formatClaimInputValue(def, nextClaims[def.claimName]);
      }
      setDraftInputs(nextDrafts);
      setNotice(`已读取 sub（${sub.slice(0, 18)}…）的站点级 Claims。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "读取用户站点 Claims 失败");
    } finally {
      setReadingClaims(false);
    }
  }

  async function handleWriteSingleClaim(def: SiteClaimDefinitionItem) {
    if (!loadedSub) return;
    setError("");
    setNotice("");

    const rawInput = draftInputs[def.claimName] ?? "";
    let parsedValue: unknown;
    if (def.valueType === "boolean") {
      parsedValue = rawInput === "true";
    } else if (def.valueType === "number") {
      const num = Number(rawInput);
      if (rawInput.trim() === "" || !Number.isFinite(num)) {
        setError(`Claim「${def.claimName}」必须为有效数字`);
        return;
      }
      parsedValue = num;
    } else if (def.valueType === "string[]") {
      const arr = rawInput
        .split(/[\r\n,]+/)
        .map((x) => x.trim())
        .filter(Boolean);
      if (arr.length > 20) {
        setError(`Claim「${def.claimName}」最多支持 20 项字符串`);
        return;
      }
      parsedValue = arr;
    } else {
      parsedValue = rawInput;
    }

    setSavingClaimName(def.claimName);
    try {
      const res = await adminApi.writeSiteClaims(siteId, {
        sub: loadedSub,
        claimName: def.claimName,
        value: parsedValue,
      });
      setClaimValues((prev) => ({ ...prev, [def.claimName]: res.value }));
      setNotice(`已保存用户 Claim「${def.claimName}」（来源：${res.source}）。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `保存 Claim「${def.claimName}」失败`);
    } finally {
      setSavingClaimName(null);
    }
  }

  return (
    <div className="space-y-4 text-xs">
      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-md border border-emerald-500/40 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400"
        >
          {notice}
        </div>
      )}

      {/* 1. 已登记的 Claim 定义目录 */}
      <div className="space-y-2 rounded-md border border-border p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-foreground">已登记 Claim 定义（{definitions.length}）</span>
          <span className="text-[11px] text-muted-foreground">点击任意定义可回填更新</span>
        </div>
        {definitions.length === 0 ? (
          <div className="rounded bg-muted/40 p-2.5 text-muted-foreground">
            该站点尚未定义自定义 Claim，可在下方新增。
          </div>
        ) : (
          <div className="divide-y divide-border rounded-md border border-border">
            {definitions.map((def) => (
              <button
                key={def.id}
                type="button"
                onClick={() => fillDefinitionForm(def)}
                className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left transition-colors hover:bg-muted/40"
              >
                <div className="min-w-0">
                  <div className="font-mono font-medium text-foreground">{def.claimName}</div>
                  <div className="text-[11px] text-muted-foreground">
                    maxLength={def.maxLength} 字节
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {def.valueType}
                  </Badge>
                  <Badge variant={def.tenantWritable ? "default" : "secondary"} className="text-[10px]">
                    {def.tenantWritable ? "租户可写" : "仅平台写"}
                  </Badge>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 2. 定义/更新 Claim 表单 */}
      <div className="space-y-3 rounded-md border border-border p-3">
        <div className="font-medium text-foreground">定义 / 更新 Claim 规则</div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="claim-def-name" className="text-xs">
              Claim 名称（claimName）
            </Label>
            <Input
              id="claim-def-name"
              disabled={!canDefineClaim}
              value={claimName}
              onChange={(e) => setClaimName(e.target.value)}
              placeholder="例如：campus_role"
              className="h-8 font-mono text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="claim-def-type" className="text-xs">
              值类型（valueType）
            </Label>
            <select
              id="claim-def-type"
              disabled={!canDefineClaim}
              value={valueType}
              onChange={(e) => setValueType(e.target.value as SiteClaimValueType)}
              className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="string">string（字符串）</option>
              <option value="number">number（数字）</option>
              <option value="boolean">boolean（布尔值）</option>
              <option value="string[]">string[]（字符串数组，≤20项）</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="claim-def-maxlen" className="text-xs">
              最大字节长度（1~1024）
            </Label>
            <Input
              id="claim-def-maxlen"
              type="number"
              min={1}
              max={1024}
              disabled={!canDefineClaim}
              value={maxLength}
              onChange={(e) =>
                setMaxLength(Math.max(1, Math.min(1024, Number(e.target.value) || 1)))
              }
              className="h-8 text-xs"
            />
          </div>
          <div className="flex items-center justify-between rounded-md border border-border bg-muted/20 px-2.5 py-1.5">
            <div>
              <div className="text-xs">允许租户写入</div>
              <div className="text-[10px] text-muted-foreground">tenantWritable</div>
            </div>
            <Switch
              checked={tenantWritable}
              disabled={!canDefineClaim}
              aria-label="允许租户写入该 Claim"
              onCheckedChange={setTenantWritable}
            />
          </div>
        </div>
        {canDefineClaim ? (
          <div className="flex justify-end">
            <Button size="sm" disabled={savingDef} onClick={() => void handleSaveDefinition()}>
              <Plus className="mr-1.5 size-3.5" aria-hidden="true" />
              {savingDef ? "保存中…" : "保存 Claim 定义"}
            </Button>
          </div>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            仅 Super Admin 或所属租户管理员可定义/更新站点 Claim 规则。
          </p>
        )}
      </div>

      {/* 3. 按站点 sub 读取并编辑用户站点级 Claim */}
      <div className="space-y-3 rounded-md border border-border p-3">
        <div className="font-medium text-foreground">读写用户站点级 Claims（按站点 sub）</div>

        <div className="flex flex-wrap gap-2">
          <Input
            aria-label="目标用户站点 sub"
            value={targetSub}
            onChange={(e) => setTargetSub(e.target.value)}
            placeholder="输入站点 sub，或点选下方已授权用户…"
            className="h-8 min-w-[180px] flex-1 font-mono text-xs"
          />
          <Button
            size="sm"
            variant="outline"
            disabled={readingClaims || !targetSub.trim()}
            onClick={() => void handleReadUserClaims()}
          >
            {readingClaims ? (
              <RefreshCw className="mr-1 size-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="mr-1 size-3.5" aria-hidden="true" />
            )}
            读取 Claims
          </Button>
        </div>

        {siteUsers && siteUsers.users.length > 0 && (
          <div className="space-y-1">
            <div className="text-[11px] text-muted-foreground">快捷选择已授权用户 sub：</div>
            <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
              {siteUsers.users.slice(0, 12).map((u) => (
                <Button
                  key={u.sub}
                  type="button"
                  size="sm"
                  variant={loadedSub === u.sub ? "default" : "outline"}
                  className="h-6 max-w-full px-2 font-mono text-[11px]"
                  onClick={() => void handleReadUserClaims(u.sub)}
                >
                  <span className="truncate max-w-[180px]">
                    {u.email ? `${u.email} (${u.sub.slice(0, 10)}…)` : u.sub}
                  </span>
                </Button>
              ))}
            </div>
          </div>
        )}

        {loadedSub && (
          <div className="space-y-2.5 border-t border-border pt-3">
            <div className="break-all font-mono text-[11px] text-muted-foreground">
              当前目标 sub：{loadedSub}
            </div>

            {definitions.length === 0 ? (
              <div className="text-muted-foreground">
                请先在上方登记 Claim 定义后再为用户写入值。
              </div>
            ) : (
              <div className="space-y-2">
                {definitions.map((def) => {
                  const canEditThis = canWriteSites && (isSuperAdmin || def.tenantWritable);
                  const draft = draftInputs[def.claimName] ?? "";
                  return (
                    <div
                      key={def.id}
                      className="space-y-1.5 rounded-md border border-border bg-muted/15 p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-medium">{def.claimName}</span>
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {def.valueType}
                          </Badge>
                        </div>
                        {!canEditThis && (
                          <span className="text-[10px] text-muted-foreground">仅平台管理员可写</span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {def.valueType === "boolean" ? (
                          <select
                            aria-label={`编辑 ${def.claimName}`}
                            disabled={!canEditThis}
                            value={draft === "true" ? "true" : "false"}
                            onChange={(e) =>
                              setDraftInputs((prev) => ({
                                ...prev,
                                [def.claimName]: e.target.value,
                              }))
                            }
                            className="flex h-8 flex-1 rounded-md border border-input bg-background px-2 text-xs"
                          >
                            <option value="false">false</option>
                            <option value="true">true</option>
                          </select>
                        ) : (
                          <Input
                            aria-label={`编辑 ${def.claimName}`}
                            type={def.valueType === "number" ? "number" : "text"}
                            disabled={!canEditThis}
                            value={draft}
                            onChange={(e) =>
                              setDraftInputs((prev) => ({
                                ...prev,
                                [def.claimName]: e.target.value,
                              }))
                            }
                            placeholder={
                              def.valueType === "string[]"
                                ? "逗号分隔多个字符串，如：editor, reviewer"
                                : `输入 ${def.valueType} 值`
                            }
                            className="h-8 flex-1 text-xs"
                          />
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!canEditThis || savingClaimName === def.claimName}
                          onClick={() => void handleWriteSingleClaim(def)}
                        >
                          <Save className="mr-1 size-3.5" aria-hidden="true" />
                          {savingClaimName === def.claimName ? "保存中…" : "保存"}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
