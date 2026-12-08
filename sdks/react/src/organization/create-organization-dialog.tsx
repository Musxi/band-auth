/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useEffect, useState, type FormEvent } from "react";
import type { OrganizationRecord } from "@band-auth/js";
import { Button, Input, Label } from "@idp/ui/atoms";
import { Modal } from "@idp/ui/primitives";
import { useBandAuth } from "../auth-context.js";
import { resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { generateOrganizationSlug, getOrgText } from "./org-shared.js";

export interface CreateOrganizationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 是否隐藏 Slug 输入（隐藏时自动按名称生成） */
  hideSlug?: boolean;
  /** 创建并激活成功后的回调 */
  onSuccess?: (organization: OrganizationRecord) => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 创建组织弹窗组件：支持名称自动推导 Slug、表单校验与创建后自动设为当前激活组织。
 */
export function CreateOrganizationDialog({
  open,
  onOpenChange,
  hideSlug = false,
  onSuccess,
  onError,
  className,
  classNames,
}: CreateOrganizationDialogProps) {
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

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState("");

  useEffect(() => {
    if (!open) {
      setName("");
      setSlug("");
      setSlugEdited(false);
      setErrorText("");
    }
  }, [open]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const trimmedName = name.trim();
    const resolvedSlug = (hideSlug ? generateOrganizationSlug(trimmedName) : slug.trim()) ||
      `org-${Date.now().toString(36)}`;

    if (!trimmedName) {
      setErrorText(locale === "en-US" ? "Organization name is required." : "请输入组织名称");
      return;
    }

    setBusy(true);
    setErrorText("");
    try {
      const created = await client.organization.create({
        name: trimmedName,
        slug: resolvedSlug,
      });
      await client.organization.setActive({ organizationId: created.id }).catch(() => null);
      await refreshSession();
      onOpenChange(false);
      await onSuccess?.(created);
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
      title={t.createOrg}
      description={t.createOrgDesc}
      onClose={() => {
        if (!busy) onOpenChange(false);
      }}
    >
      <form
        onSubmit={handleSubmit}
        className={slot("modal", `ba:flex ba:flex-col ba:gap-4 ${className ?? ""}`)}
      >
        {errorText && (
          <div
            role="alert"
            className={slot("error", "ba:rounded-md ba:border ba:border-destructive/40 ba:bg-destructive/10 ba:px-3 ba:py-2 ba:text-xs ba:text-destructive")}
          >
            {errorText}
          </div>
        )}

        <div className="ba:flex ba:flex-col ba:gap-1.5">
          <Label htmlFor="band-auth-create-org-name" className={slot("label", "ba:text-xs ba:font-medium")}>
            {t.orgName}
          </Label>
          <Input
            id="band-auth-create-org-name"
            type="text"
            required
            maxLength={80}
            disabled={busy}
            placeholder={t.orgNamePlaceholder}
            value={name}
            onChange={(e) => {
              const nextName = e.target.value;
              setName(nextName);
              if (!slugEdited) {
                setSlug(generateOrganizationSlug(nextName));
              }
            }}
            className={slot("input", "ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:text-sm")}
          />
        </div>

        {!hideSlug && (
          <div className="ba:flex ba:flex-col ba:gap-1.5">
            <Label htmlFor="band-auth-create-org-slug" className={slot("label", "ba:text-xs ba:font-medium")}>
              {t.orgSlug}
            </Label>
            <Input
              id="band-auth-create-org-slug"
              type="text"
              required
              maxLength={80}
              disabled={busy}
              placeholder={t.orgSlugPlaceholder}
              value={slug}
              onChange={(e) => {
                setSlug(e.target.value.toLowerCase().replaceAll(/[^a-z0-9-]/gu, "-"));
                setSlugEdited(true);
              }}
              className={slot("input", "ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:font-mono ba:text-sm")}
            />
          </div>
        )}

        <div className="ba:flex ba:items-center ba:justify-end ba:gap-2 ba:pt-1">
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
            type="submit"
            disabled={busy || !name.trim()}
            className={slot("primaryButton", "ba:h-9 ba:rounded-md ba:bg-primary ba:px-4 ba:text-xs ba:font-medium ba:text-primary-foreground ba:cursor-pointer")}
          >
            {busy ? localization.common.saving : t.createOrg}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
