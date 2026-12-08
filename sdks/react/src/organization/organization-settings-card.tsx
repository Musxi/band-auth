/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useEffect, useState, type FormEvent } from "react";
import type { FullOrganizationRecord, OrganizationRecord } from "@band-auth/js";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label } from "@idp/ui/atoms";
import { Modal, StatusText } from "@idp/ui/primitives";
import { Building2, LogOut, Trash2 } from "lucide-react";
import { useBandAuth } from "../auth-context.js";
import { resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { LeaveOrganizationDialog } from "./leave-organization-dialog.js";
import { getOrgText } from "./org-shared.js";

export interface OrganizationSettingsCardProps {
  organization?: OrganizationRecord | FullOrganizationRecord | null;
  organizationId?: string;
  hideSlug?: boolean;
  canUpdate?: boolean;
  canDelete?: boolean;
  onUpdated?: (organization: OrganizationRecord) => void | Promise<void>;
  onDeleted?: () => void | Promise<void>;
  onLeft?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 组织设置卡片组件：编辑名称、Slug、Logo URL，以及危险区中的退出组织与解散组织操作。
 */
export function OrganizationSettingsCard({
  organization: orgProp,
  organizationId: orgIdProp,
  hideSlug = false,
  canUpdate: canUpdateProp,
  canDelete: canDeleteProp,
  onUpdated,
  onDeleted,
  onLeft,
  onError,
  className,
  classNames,
}: OrganizationSettingsCardProps) {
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

  const [fetchedOrg, setFetchedOrg] = useState<OrganizationRecord | null>(null);
  const org = orgProp ?? fetchedOrg;
  const targetOrgId = orgIdProp ?? org?.id;

  const [name, setName] = useState(org?.name ?? "");
  const [slug, setSlug] = useState(org?.slug ?? "");
  const [logo, setLogo] = useState(org?.logo ?? "");
  const [canUpdate, setCanUpdate] = useState<boolean>(canUpdateProp ?? true);
  const [canDelete, setCanDelete] = useState<boolean>(canDeleteProp ?? false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ tone: "nominal" | "danger"; text: string } | null>(null);

  const [leaveOpen, setLeaveOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmSlug, setDeleteConfirmSlug] = useState("");
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (orgProp || !orgIdProp) return;
    let active = true;
    void client.organization
      .getFull({ organizationId: orgIdProp })
      .then((res) => {
        if (active && res) setFetchedOrg(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [client, orgIdProp, orgProp]);

  useEffect(() => {
    if (!org) return;
    setName(org.name);
    setSlug(org.slug);
    setLogo(org.logo ?? "");
  }, [org]);

  useEffect(() => {
    if (!targetOrgId) return;
    let active = true;
    if (canUpdateProp === undefined) {
      void client.organization
        .hasPermission({ organizationId: targetOrgId, permissions: { organization: ["update"] } })
        .then((res) => {
          if (active) setCanUpdate(Boolean(res.success));
        })
        .catch(() => {
          if (active) setCanUpdate(false);
        });
    } else {
      setCanUpdate(canUpdateProp);
    }
    if (canDeleteProp === undefined) {
      void client.organization
        .hasPermission({ organizationId: targetOrgId, permissions: { organization: ["delete"] } })
        .then((res) => {
          if (active) setCanDelete(Boolean(res.success));
        })
        .catch(() => {
          if (active) setCanDelete(false);
        });
    } else {
      setCanDelete(canDeleteProp);
    }
    return () => {
      active = false;
    };
  }, [canDeleteProp, canUpdateProp, client, targetOrgId]);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!targetOrgId || !canUpdate || saving) return;
    setSaving(true);
    setStatus(null);
    try {
      const updated = await client.organization.update({
        organizationId: targetOrgId,
        data: {
          name: name.trim(),
          ...(!hideSlug ? { slug: slug.trim() } : {}),
          logo: logo.trim() ? logo.trim() : null,
        },
      });
      setFetchedOrg(updated);
      setStatus({ tone: "nominal", text: t.profileSaved });
      await refreshSession();
      await onUpdated?.(updated);
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ tone: "danger", text: errObj.message || localization.common.unknownError });
      onError?.(errObj);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!org || !canDelete || deleting) return;
    setDeleting(true);
    setStatus(null);
    try {
      await client.organization.delete({ organizationId: org.id });
      await refreshSession();
      setDeleteOpen(false);
      await onDeleted?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ tone: "danger", text: errObj.message || localization.common.unknownError });
      onError?.(errObj);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className={slot("root", `ba:flex ba:flex-col ba:gap-6 ${className ?? ""}`)}>
      <Card className={slot("card", "ba:rounded-xl ba:border ba:border-border ba:bg-card ba:text-card-foreground ba:shadow-xs")}>
        <CardHeader className={slot("header", "ba:border-b ba:border-border ba:px-6 ba:py-5")}>
          <CardTitle className={slot("title", "ba:text-base ba:font-semibold")}>{t.profileTitle}</CardTitle>
          <CardDescription className={slot("description", "ba:text-xs ba:text-muted-foreground")}>
            {t.profileDesc}
          </CardDescription>
        </CardHeader>
        <CardContent className={slot("content", "ba:px-6 ba:py-5")}>
          <form onSubmit={handleSave} className="ba:flex ba:flex-col ba:gap-4">
            {status && <StatusText tone={status.tone} label={status.text} />}

            <div className="ba:flex ba:items-center ba:gap-3">
              {logo.trim() ? (
                <img
                  src={logo.trim()}
                  alt={name || t.orgName}
                  className="ba:size-12 ba:shrink-0 ba:rounded-lg ba:border ba:border-border ba:object-cover"
                />
              ) : (
                <div className="ba:inline-flex ba:size-12 ba:shrink-0 ba:items-center ba:justify-center ba:rounded-lg ba:border ba:border-border ba:bg-muted/50 ba:text-muted-foreground">
                  <Building2 className="ba:size-5" aria-hidden="true" />
                </div>
              )}
              <div className="ba:flex ba:flex-1 ba:flex-col ba:gap-1.5">
                <Label htmlFor="band-auth-org-logo" className={slot("label", "ba:text-xs ba:font-medium")}>
                  {t.orgLogo}
                </Label>
                <Input
                  id="band-auth-org-logo"
                  type="url"
                  disabled={saving || !canUpdate || !org}
                  placeholder={t.orgLogoPlaceholder}
                  value={logo}
                  onChange={(e) => setLogo(e.target.value)}
                  className={slot("input", "ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:text-sm")}
                />
              </div>
            </div>

            <div className="ba:grid ba:gap-4 sm:ba:grid-cols-2">
              <div className="ba:flex ba:flex-col ba:gap-1.5">
                <Label htmlFor="band-auth-org-name" className={slot("label", "ba:text-xs ba:font-medium")}>
                  {t.orgName}
                </Label>
                <Input
                  id="band-auth-org-name"
                  type="text"
                  required
                  maxLength={80}
                  disabled={saving || !canUpdate || !org}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={slot("input", "ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:text-sm")}
                />
              </div>

              {!hideSlug && (
                <div className="ba:flex ba:flex-col ba:gap-1.5">
                  <Label htmlFor="band-auth-org-slug" className={slot("label", "ba:text-xs ba:font-medium")}>
                    {t.orgSlug}
                  </Label>
                  <Input
                    id="band-auth-org-slug"
                    type="text"
                    required
                    maxLength={80}
                    disabled={saving || !canUpdate || !org}
                    value={slug}
                    onChange={(e) => setSlug(e.target.value.toLowerCase().replaceAll(/[^a-z0-9-]/gu, "-"))}
                    className={slot("input", "ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:font-mono ba:text-sm")}
                  />
                </div>
              )}
            </div>

            {canUpdate && (
              <div className="ba:flex ba:justify-end">
                <Button
                  type="submit"
                  disabled={saving || !org || !name.trim()}
                  className={slot("primaryButton", "ba:h-9 ba:rounded-md ba:bg-primary ba:px-4 ba:text-xs ba:font-medium ba:text-primary-foreground ba:cursor-pointer")}
                >
                  {saving ? localization.common.saving : localization.common.save}
                </Button>
              </div>
            )}
          </form>
        </CardContent>
      </Card>

      {org && (
        <Card className={slot("card", "ba:rounded-xl ba:border ba:border-destructive/30 ba:bg-card ba:text-card-foreground ba:shadow-xs")}>
          <CardHeader className="ba:border-b ba:border-border ba:px-6 ba:py-5">
            <CardTitle className="ba:text-base ba:font-semibold ba:text-destructive">
              {t.dangerZoneTitle}
            </CardTitle>
            <CardDescription className="ba:text-xs ba:text-muted-foreground">
              {t.dangerZoneDesc}
            </CardDescription>
          </CardHeader>
          <CardContent className="ba:flex ba:flex-col ba:gap-4 ba:px-6 ba:py-5">
            <div className="ba:flex ba:flex-col ba:gap-3 sm:ba:flex-row sm:ba:items-center sm:ba:justify-between">
              <div className="ba:space-y-0.5">
                <p className="ba:text-sm ba:font-medium">{t.leaveOrg}</p>
                <p className="ba:text-xs ba:text-muted-foreground">{t.leaveOrgDesc}</p>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => setLeaveOpen(true)}
                className="ba:inline-flex ba:h-8 ba:shrink-0 ba:items-center ba:gap-1.5 ba:rounded-md ba:border ba:border-destructive/40 ba:px-3 ba:text-xs ba:font-medium ba:text-destructive ba:cursor-pointer hover:ba:bg-destructive/10"
              >
                <LogOut className="ba:size-3.5" aria-hidden="true" />
                <span>{t.leaveOrg}</span>
              </Button>
            </div>

            {canDelete && (
              <div className="ba:flex ba:flex-col ba:gap-3 ba:border-t ba:border-border ba:pt-4 sm:ba:flex-row sm:ba:items-center sm:ba:justify-between">
                <div className="ba:space-y-0.5">
                  <p className="ba:text-sm ba:font-medium">{t.deleteOrg}</p>
                  <p className="ba:text-xs ba:text-muted-foreground">{t.deleteOrgDesc}</p>
                </div>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => {
                    setDeleteConfirmSlug("");
                    setDeleteOpen(true);
                  }}
                  className={slot("destructiveButton", "ba:inline-flex ba:h-8 ba:shrink-0 ba:items-center ba:gap-1.5 ba:rounded-md ba:bg-destructive ba:px-3 ba:text-xs ba:font-medium ba:text-destructive-foreground ba:cursor-pointer")}
                >
                  <Trash2 className="ba:size-3.5" aria-hidden="true" />
                  <span>{t.deleteOrg}</span>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {org && (
        <>
          <LeaveOrganizationDialog
            open={leaveOpen}
            onOpenChange={setLeaveOpen}
            organization={org}
            onSuccess={onLeft}
            onError={onError}
            classNames={classNames}
          />
          <Modal
            open={deleteOpen}
            title={t.deleteOrg}
            description={t.deleteOrgDesc}
            onClose={() => {
              if (!deleting) setDeleteOpen(false);
            }}
          >
            <div className="ba:flex ba:flex-col ba:gap-4">
              <div className="ba:space-y-1.5">
                <Label htmlFor="band-auth-delete-org-slug" className="ba:text-xs ba:font-medium">
                  {t.deleteConfirmHint}{" "}
                  <code className="ba:rounded ba:bg-muted ba:px-1.5 ba:py-0.5 ba:font-mono">{org.slug}</code>
                </Label>
                <Input
                  id="band-auth-delete-org-slug"
                  type="text"
                  disabled={deleting}
                  placeholder={org.slug}
                  value={deleteConfirmSlug}
                  onChange={(e) => setDeleteConfirmSlug(e.target.value)}
                  className={slot("input", "ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:font-mono ba:text-sm")}
                />
              </div>
              <div className="ba:flex ba:items-center ba:justify-end ba:gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={deleting}
                  onClick={() => setDeleteOpen(false)}
                  className="ba:h-9 ba:rounded-md ba:border ba:border-border ba:px-3.5 ba:text-xs ba:cursor-pointer"
                >
                  {localization.common.cancel}
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={deleting || deleteConfirmSlug.trim() !== org.slug}
                  onClick={() => void handleDelete()}
                  className="ba:h-9 ba:rounded-md ba:bg-destructive ba:px-4 ba:text-xs ba:font-medium ba:text-destructive-foreground ba:cursor-pointer"
                >
                  {deleting ? localization.common.loading : t.deleteOrg}
                </Button>
              </div>
            </div>
          </Modal>
        </>
      )}
    </div>
  );
}
