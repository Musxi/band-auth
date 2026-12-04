// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useState, type FormEvent } from "react";
import { Button, Input, Label, Modal } from "@idp/ui";
import { AdminNoticeBanner, useAdminEnv, useStepUpRunner } from "./admin-shared.js";
import type { AdminComponentBaseProps, AdminUserRecord } from "./admin-types.js";
import type { BandAuthAdminClient } from "./widget-client.js";

export interface CreateUserDialogProps extends AdminComponentBaseProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  adminClient?: BandAuthAdminClient;
  poolId?: string;
  tenantId?: string;
  onSuccess?: (user: AdminUserRecord) => void | Promise<void>;
}

/**
 * 创建用户弹窗：支持 console（/platform/users）与 widget（/platform/widgets/api/users）双传输层，
 * 并自动处理 Step-Up TOTP 二次验证。
 */
export function CreateUserDialog({
  open,
  onOpenChange,
  poolId: poolIdProp,
  tenantId: tenantIdProp,
  onSuccess,
  ...baseProps
}: CreateUserDialogProps) {
  const { adminClient, isConsole, locale, t, slot, formatErr } = useAdminEnv(baseProps);
  const { runWithStepUp, stepUpElement } = useStepUpRunner(locale);

  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [emailVerified, setEmailVerified] = useState(true);
  const [poolId, setPoolId] = useState(poolIdProp ?? "");
  const [tenantId, setTenantId] = useState(tenantIdProp ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email.trim() || !name.trim() || busy) return;
    if (password && (password.length < 12 || password.length > 128)) {
      setError(t.users.passwordHint);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await runWithStepUp(async (totpCode) => {
        const res = await adminClient.createUser({
          email: email.trim(),
          name: name.trim(),
          ...(password ? { password } : {}),
          emailVerified,
          ...(isConsole && (poolId.trim() || poolIdProp)
            ? { poolId: (poolId.trim() || poolIdProp) }
            : {}),
          ...(isConsole && (tenantId.trim() || tenantIdProp)
            ? { tenantId: (tenantId.trim() || tenantIdProp) }
            : {}),
          ...(totpCode ? { totpCode } : {}),
        });
        setEmail("");
        setName("");
        setPassword("");
        onOpenChange(false);
        await onSuccess?.(res.user);
      }, t.users.createUser);
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(formatErr(err));
      setError(formatErr(err));
      baseProps.onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Modal
        open={open}
        title={t.users.createUser}
        onClose={() => onOpenChange(false)}
      >
        <form onSubmit={handleSubmit} className="ba:space-y-3.5">
          <AdminNoticeBanner error={error} />
          <div className="ba:space-y-1.5">
            <Label htmlFor="ba-admin-create-email">{t.users.email}</Label>
            <Input
              id="ba-admin-create-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="user@example.com"
              className={slot("input")}
              disabled={busy}
            />
          </div>
          <div className="ba:space-y-1.5">
            <Label htmlFor="ba-admin-create-name">{t.users.name}</Label>
            <Input
              id="ba-admin-create-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Alice"
              className={slot("input")}
              disabled={busy}
            />
          </div>
          <div className="ba:space-y-1.5">
            <Label htmlFor="ba-admin-create-pwd">{t.users.password}</Label>
            <Input
              id="ba-admin-create-pwd"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t.users.passwordHint}
              className={slot("input")}
              disabled={busy}
            />
          </div>
          {isConsole && !poolIdProp && (
            <div className="ba:grid ba:grid-cols-2 ba:gap-2">
              <div className="ba:space-y-1">
                <Label htmlFor="ba-admin-create-tenant">{t.users.tenantId}</Label>
                <Input
                  id="ba-admin-create-tenant"
                  value={tenantId}
                  onChange={(e) => setTenantId(e.target.value)}
                  className={slot("input")}
                  disabled={busy}
                />
              </div>
              <div className="ba:space-y-1">
                <Label htmlFor="ba-admin-create-pool">{t.users.poolId}</Label>
                <Input
                  id="ba-admin-create-pool"
                  value={poolId}
                  onChange={(e) => setPoolId(e.target.value)}
                  className={slot("input")}
                  disabled={busy}
                />
              </div>
            </div>
          )}
          <label className="ba:flex ba:items-center ba:gap-2 ba:text-xs ba:text-foreground ba:cursor-pointer">
            <input
              type="checkbox"
              checked={emailVerified}
              onChange={(e) => setEmailVerified(e.target.checked)}
              disabled={busy}
            />
            <span>{t.users.emailVerified}</span>
          </label>
          <div className="ba:flex ba:justify-end ba:gap-2 ba:pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onOpenChange(false)}
              className={slot("outlineButton")}
            >
              {t.common.cancel}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={busy}
              className={slot("primaryButton")}
            >
              {busy ? t.common.saving : t.common.create}
            </Button>
          </div>
        </form>
      </Modal>
      {stepUpElement}
    </>
  );
}
