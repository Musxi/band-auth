/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useState } from "react";
import type { OrganizationRecord } from "@band-auth/js";
import { Button } from "@idp/ui/atoms";
import { Modal } from "@idp/ui/primitives";
import { useBandAuth } from "../auth-context.js";
import { resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { getOrgText } from "./org-shared.js";

export interface LeaveOrganizationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organization: Pick<OrganizationRecord, "id" | "name" | "slug">;
  onSuccess?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  classNames?: BandAuthClassNames;
}

/**
 * 退出组织二次确认弹窗组件。
 */
export function LeaveOrganizationDialog({
  open,
  onOpenChange,
  organization,
  onSuccess,
  onError,
  classNames,
}: LeaveOrganizationDialogProps) {
  const {
    client,
    locale,
    localization,
    refreshSession,
    classNames: providerClassNames,
  } = useBandAuth();
  const t = getOrgText(locale, localization);

  const slot = (key: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(key, base, providerClassNames, classNames);

  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState("");

  async function handleConfirmLeave() {
    if (busy) return;
    setBusy(true);
    setErrorText("");
    try {
      await client.organization.leave({ organizationId: organization.id });
      await refreshSession();
      onOpenChange(false);
      await onSuccess?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setErrorText(errObj.message || localization.common.unknownError);
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      title={t.leaveOrg}
      description={t.leaveOrgDesc}
      onClose={() => {
        if (!busy) {
          setErrorText("");
          onOpenChange(false);
        }
      }}
    >
      <div className="ba:flex ba:flex-col ba:gap-4">
        <div className="ba:rounded-lg ba:border ba:border-border ba:bg-muted/40 ba:px-3.5 ba:py-2.5">
          <p className="ba:text-sm ba:font-medium ba:text-foreground">{organization.name}</p>
          <p className="ba:font-mono ba:text-xs ba:text-muted-foreground">{organization.slug}</p>
        </div>

        {errorText && (
          <div
            role="alert"
            className={slot("error", "ba:rounded-md ba:border ba:border-destructive/40 ba:bg-destructive/10 ba:px-3 ba:py-2 ba:text-xs ba:text-destructive")}
          >
            {errorText}
          </div>
        )}

        <div className="ba:flex ba:items-center ba:justify-end ba:gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => onOpenChange(false)}
            className={slot("outlineButton", "ba:h-9 ba:rounded-md ba:border ba:border-border ba:bg-background ba:px-3.5 ba:text-xs ba:font-medium ba:cursor-pointer")}
          >
            {localization.common.cancel}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={() => void handleConfirmLeave()}
            className={slot("destructiveButton", "ba:h-9 ba:rounded-md ba:bg-destructive ba:px-4 ba:text-xs ba:font-medium ba:text-destructive-foreground ba:cursor-pointer")}
          >
            {busy ? localization.common.loading : t.leaveOrg}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
