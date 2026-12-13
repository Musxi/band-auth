/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useCallback, useEffect, useRef, useState } from "react";
import type { OrganizationRecord } from "@band-auth/js";
import { Button } from "@idp/ui/atoms";
import { Building2, Check, ChevronsUpDown, Plus, Settings, User } from "lucide-react";
import { useBandAuth, useSession } from "../auth-context.js";
import { resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { CreateOrganizationDialog } from "./create-organization-dialog.js";
import { getOrgText } from "./org-shared.js";

export interface OrganizationSwitcherProps {
  /** 可选外部传入组织列表（省略时自动拉取） */
  organizations?: OrganizationRecord[];
  /** 可选外部传入当前激活组织 */
  activeOrganization?: OrganizationRecord | null;
  hideCreate?: boolean;
  hidePersonal?: boolean;
  hideSlug?: boolean;
  /** 切换组织后的回调 */
  onSelectOrganization?: (organization: OrganizationRecord | null) => void | Promise<void>;
  /** 点击“管理组织”操作按钮的回调 */
  onManageClick?: (organization: OrganizationRecord) => void;
  /** 创建组织成功回调 */
  onCreateSuccess?: (organization: OrganizationRecord) => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

function OrgAvatar({ org }: { org?: Pick<OrganizationRecord, "name" | "logo"> | null }) {
  if (org?.logo) {
    return (
      <img
        src={org.logo}
        alt={org.name}
        className="ba:size-6 ba:shrink-0 ba:rounded-md ba:border ba:border-border ba:object-cover"
      />
    );
  }
  const initial = org?.name?.trim()?.slice(0, 1).toUpperCase();
  return (
    <span className="ba:inline-flex ba:size-6 ba:shrink-0 ba:items-center ba:justify-center ba:rounded-md ba:bg-primary/10 ba:text-xs ba:font-semibold ba:text-primary">
      {initial || <Building2 className="ba:size-3.5" aria-hidden="true" />}
    </span>
  );
}

/**
 * 组织切换器组件：展示当前激活组织或个人工作区，支持下拉切换、切回个人空间与触发创建新组织弹窗。
 */
export function OrganizationSwitcher({
  organizations: orgsProp,
  activeOrganization: activeOrgProp,
  hideCreate = false,
  hidePersonal = false,
  hideSlug = false,
  onSelectOrganization,
  onManageClick,
  onCreateSuccess,
  onError,
  className,
  classNames,
}: OrganizationSwitcherProps) {
  const {
    client,
    locale,
    localization,
    refreshSession,
    classNames: providerClassNames,
  } = useBandAuth();
  const { isAuthenticated, session, user } = useSession();
  const t = getOrgText(locale, localization);

  const slot = (key: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(key, base, providerClassNames, classNames);

  const [fetchedOrgs, setFetchedOrgs] = useState<OrganizationRecord[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const loadOrganizations = useCallback(async () => {
    if (!isAuthenticated || orgsProp !== undefined) return;
    try {
      const list = await client.organization.list();
      setFetchedOrgs(Array.isArray(list) ? list : []);
    } catch (err) {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  }, [client, isAuthenticated, onError, orgsProp]);

  useEffect(() => {
    void loadOrganizations();
  }, [loadOrganizations]);

  useEffect(() => {
    if (!menuOpen || typeof document === "undefined") return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [menuOpen]);

  const organizations = orgsProp ?? fetchedOrgs;
  const activeOrg =
    activeOrgProp !== undefined
      ? activeOrgProp
      : organizations.find((item) => item.id === session?.activeOrganizationId) ?? null;

  async function handleSwitch(org: OrganizationRecord | null) {
    if (switchingId !== null) return;
    setSwitchingId(org?.id ?? "__personal__");
    try {
      await client.organization.setActive({ organizationId: org?.id ?? null });
      await refreshSession();
      setMenuOpen(false);
      await onSelectOrganization?.(org);
    } catch (err) {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setSwitchingId(null);
    }
  }

  return (
    <div
      ref={containerRef}
      data-band-auth-org-switcher=""
      className={slot("root", `ba:relative ba:inline-block ${className ?? ""}`)}
    >
      <Button
        type="button"
        variant="outline"
        disabled={!isAuthenticated}
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        aria-label={t.switchOrg}
        onClick={() => setMenuOpen((prev) => !prev)}
        className={slot(
          "outlineButton",
          "ba:inline-flex ba:h-10 ba:min-w-48 ba:items-center ba:justify-between ba:gap-2.5 ba:rounded-lg ba:border ba:border-border ba:bg-card ba:px-3 ba:text-left ba:text-sm ba:font-medium ba:text-foreground ba:shadow-xs ba:cursor-pointer ba:hover:bg-accent",
        )}
      >
        <span className="ba:flex ba:min-w-0 ba:items-center ba:gap-2">
          {activeOrg ? (
            <>
              <OrgAvatar org={activeOrg} />
              <span className="ba:flex ba:min-w-0 ba:flex-col">
                <span className="ba:truncate ba:text-xs ba:font-semibold">{activeOrg.name}</span>
                {!hideSlug && (
                  <span className="ba:truncate ba:font-mono ba:text-[11px] ba:text-muted-foreground">
                    {activeOrg.slug}
                  </span>
                )}
              </span>
            </>
          ) : !hidePersonal && user ? (
            <>
              <span className="ba:inline-flex ba:size-6 ba:shrink-0 ba:items-center ba:justify-center ba:rounded-md ba:bg-muted ba:text-muted-foreground">
                <User className="ba:size-3.5" aria-hidden="true" />
              </span>
              <span className="ba:truncate ba:text-xs ba:font-medium">
                {user.name || user.email || t.personalAccount}
              </span>
            </>
          ) : (
            <>
              <OrgAvatar />
              <span className="ba:truncate ba:text-xs ba:text-muted-foreground">{t.switchOrg}</span>
            </>
          )}
        </span>
        <ChevronsUpDown className="ba:size-3.5 ba:shrink-0 ba:text-muted-foreground" aria-hidden="true" />
      </Button>

      {menuOpen && (
        <div
          role="menu"
          className="ba:absolute ba:left-0 ba:top-full ba:z-40 ba:mt-1.5 ba:w-64 ba:rounded-xl ba:border ba:border-border ba:bg-popover ba:p-1.5 ba:text-popover-foreground ba:shadow-lg"
        >
          {activeOrg && onManageClick && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onManageClick(activeOrg);
              }}
              className="ba:mb-1 ba:flex ba:w-full ba:items-center ba:gap-2 ba:rounded-md ba:border-b ba:border-border ba:px-2.5 ba:py-2 ba:text-xs ba:font-medium ba:text-muted-foreground ba:cursor-pointer ba:hover:bg-accent ba:hover:text-foreground"
            >
              <Settings className="ba:size-3.5" aria-hidden="true" />
              <span>{t.title}</span>
            </button>
          )}

          {!hidePersonal && (
            <button
              type="button"
              role="menuitem"
              disabled={switchingId !== null}
              onClick={() => void handleSwitch(null)}
              className="ba:flex ba:w-full ba:items-center ba:justify-between ba:gap-2 ba:rounded-md ba:px-2.5 ba:py-2 ba:text-left ba:text-xs ba:cursor-pointer ba:hover:bg-accent"
            >
              <span className="ba:flex ba:items-center ba:gap-2 ba:min-w-0">
                <User className="ba:size-4 ba:shrink-0 ba:text-muted-foreground" aria-hidden="true" />
                <span className="ba:truncate ba:font-medium">{t.personalAccount}</span>
              </span>
              {!activeOrg && <Check className="ba:size-3.5 ba:text-primary" aria-hidden="true" />}
            </button>
          )}

          {organizations.map((org) => {
            const isSelected = org.id === activeOrg?.id;
            return (
              <button
                key={org.id}
                type="button"
                role="menuitem"
                disabled={switchingId !== null}
                onClick={() => void handleSwitch(org)}
                className="ba:flex ba:w-full ba:items-center ba:justify-between ba:gap-2 ba:rounded-md ba:px-2.5 ba:py-2 ba:text-left ba:text-xs ba:cursor-pointer ba:hover:bg-accent"
              >
                <span className="ba:flex ba:min-w-0 ba:items-center ba:gap-2">
                  <OrgAvatar org={org} />
                  <span className="ba:flex ba:min-w-0 ba:flex-col">
                    <span className="ba:truncate ba:font-medium">{org.name}</span>
                    {!hideSlug && (
                      <span className="ba:truncate ba:font-mono ba:text-[11px] ba:text-muted-foreground">
                        {org.slug}
                      </span>
                    )}
                  </span>
                </span>
                {isSelected && <Check className="ba:size-3.5 ba:shrink-0 ba:text-primary" aria-hidden="true" />}
              </button>
            );
          })}

          {!hideCreate && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setCreateOpen(true);
              }}
              className="ba:mt-1 ba:flex ba:w-full ba:items-center ba:gap-2 ba:rounded-md ba:border-t ba:border-border ba:px-2.5 ba:py-2 ba:text-xs ba:font-medium ba:text-primary ba:cursor-pointer ba:hover:bg-accent"
            >
              <Plus className="ba:size-3.5" aria-hidden="true" />
              <span>{t.createOrg}</span>
            </button>
          )}
        </div>
      )}

      <CreateOrganizationDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        hideSlug={hideSlug}
        onError={onError}
        onSuccess={async (created) => {
          setFetchedOrgs((prev) =>
            prev.some((item) => item.id === created.id) ? prev : [...prev, created],
          );
          await onCreateSuccess?.(created);
        }}
      />
    </div>
  );
}
