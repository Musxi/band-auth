/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useCallback, useEffect, useState } from "react";
import type {
  OrganizationInvitationRecord,
  OrganizationMemberRecord,
} from "@band-auth/js";
import { Badge, Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@idp/ui/atoms";
import { MetadataRow, StatePanel, StatusText } from "@idp/ui/primitives";
import { formatIsoDateTime } from "@idp/ui/utils";
import { Building2, Check, LogIn, X } from "lucide-react";
import { useBandAuth, useSession } from "../auth-context.js";
import { resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { navigateSafely } from "../safe-url.js";
import { cardStyle } from "../styles.js";
import {
  getOrgText,
  isPendingInvitation,
  memberRoleLabels,
  requestOrgJson,
} from "./org-shared.js";

type DetailedInvitation = OrganizationInvitationRecord & {
  organizationName?: string;
  organizationSlug?: string;
  inviterEmail?: string;
};

export interface AcceptInvitationProps {
  /** 可选显式传入邀请 ID（默认读取 URL 查询串 `?id=...` 或 `?invitationId=...`） */
  invitationId?: string;
  signInUrl?: string;
  redirectTo?: string;
  onSignInClick?: (returnUrl: string) => void;
  onAccepted?: (result: {
    invitation: OrganizationInvitationRecord;
    member: OrganizationMemberRecord;
  }) => void | Promise<void>;
  onRejected?: (invitationId: string) => void | Promise<void>;
  onReturnClick?: () => void;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * `/accept-invitation?id=...` 组织邀请确认页面组件：
 * - 支持读取 `id` 或 `invitationId` 参数；
 * - 未登录时引导用户先登录并携带邀请链接回跳；
 * - 已登录时展示邀请组织、分配角色与过期时间，支持接受或拒绝邀请。
 */
export function AcceptInvitation({
  invitationId: invitationIdProp,
  signInUrl = "/login",
  redirectTo,
  onSignInClick,
  onAccepted,
  onRejected,
  onReturnClick,
  onError,
  className,
  classNames,
}: AcceptInvitationProps) {
  const {
    client,
    transport,
    locale,
    localization,
    navigate,
    refreshSession,
    classNames: providerClassNames,
  } = useBandAuth();
  const { loaded: sessionLoaded, isAuthenticated, user } = useSession();
  const t = getOrgText(locale, localization);

  const slot = (key: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(key, base, providerClassNames, classNames);

  const resolvedInvitationId =
    invitationIdProp ??
    (typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("id") ??
        new URLSearchParams(window.location.search).get("invitationId") ??
        undefined
      : undefined);

  const [invitation, setInvitation] = useState<DetailedInvitation | null>(null);
  const [loading, setLoading] = useState(Boolean(resolvedInvitationId));
  const [busyAction, setBusyAction] = useState<"accept" | "reject" | null>(null);
  const [completedState, setCompletedState] = useState<"accepted" | "rejected" | null>(null);
  const [errorText, setErrorText] = useState("");

  const navigateTo = useCallback(
    (url: string) => {
      navigateSafely(url, navigate, { allowedOrigins: [client.baseUrl] });
    },
    [client.baseUrl, navigate],
  );

  const loadInvitation = useCallback(async () => {
    if (!resolvedInvitationId || !isAuthenticated) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorText("");
    try {
      const data = await requestOrgJson<DetailedInvitation>(
        client,
        transport,
        "GET",
        "/organization/get-invitation",
        { query: { id: resolvedInvitationId } },
      );
      setInvitation(data ?? null);
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setErrorText(errObj.message || t.invitationUnavailableDesc);
      onError?.(errObj);
    } finally {
      setLoading(false);
    }
  }, [client, isAuthenticated, onError, resolvedInvitationId, t.invitationUnavailableDesc, transport]);

  useEffect(() => {
    if (sessionLoaded && isAuthenticated) {
      void loadInvitation();
    } else if (sessionLoaded) {
      setLoading(false);
    }
  }, [isAuthenticated, loadInvitation, sessionLoaded]);

  function handleSignInRedirect() {
    const returnUrl =
      typeof window !== "undefined"
        ? `${window.location.pathname}${window.location.search}`
        : "/accept-invitation";
    if (onSignInClick) {
      onSignInClick(returnUrl);
      return;
    }
    const sep = signInUrl.includes("?") ? "&" : "?";
    navigateTo(`${signInUrl}${sep}return_to=${encodeURIComponent(returnUrl)}`);
  }

  async function handleAccept() {
    if (!resolvedInvitationId || busyAction) return;
    setBusyAction("accept");
    setErrorText("");
    try {
      const res = await client.organization.acceptInvitation({ invitationId: resolvedInvitationId });
      await refreshSession();
      setCompletedState("accepted");
      await onAccepted?.(res);
      if (!onAccepted && redirectTo) {
        navigateTo(redirectTo);
      }
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setErrorText(errObj.message || localization.common.unknownError);
      onError?.(errObj);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleReject() {
    if (!resolvedInvitationId || busyAction) return;
    setBusyAction("reject");
    setErrorText("");
    try {
      await client.organization.rejectInvitation({ invitationId: resolvedInvitationId });
      setCompletedState("rejected");
      await onRejected?.(resolvedInvitationId);
      if (!onRejected && redirectTo) {
        navigateTo(redirectTo);
      }
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setErrorText(errObj.message || localization.common.unknownError);
      onError?.(errObj);
    } finally {
      setBusyAction(null);
    }
  }

  const available = isPendingInvitation(invitation);
  const roleNames = invitation ? memberRoleLabels(invitation.role, t.builtInRoles) : [];

  return (
    <Card
      data-band-auth-accept-invitation=""
      className={slot("card", `ba:w-full ba:max-w-md ba:rounded-xl ba:border ba:border-border ba:bg-card ba:text-card-foreground ba:shadow-sm ${className ?? ""}`)}
      style={cardStyle}
    >
      <CardHeader className={slot("header", "ba:flex ba:flex-col ba:items-center ba:gap-2.5 ba:px-6 ba:pt-6 ba:text-center")}>
        <div className="ba:inline-flex ba:size-12 ba:items-center ba:justify-center ba:rounded-full ba:bg-primary/10 ba:text-primary">
          <Building2 className="ba:size-6" aria-hidden="true" />
        </div>
        <CardTitle className={slot("title", "ba:text-lg ba:font-semibold")}>
          {invitation?.organizationName || t.acceptInvitationTitle}
        </CardTitle>
        <CardDescription className={slot("description", "ba:text-sm ba:text-muted-foreground")}>
          {t.acceptInvitationDesc}
        </CardDescription>
      </CardHeader>

      <CardContent className={slot("content", "ba:flex ba:flex-col ba:gap-4 ba:px-6 ba:py-4")}>
        {errorText && (
          <div
            role="alert"
            className={slot("error", "ba:rounded-md ba:border ba:border-destructive/40 ba:bg-destructive/10 ba:px-3 ba:py-2 ba:text-xs ba:text-destructive")}
          >
            {errorText}
          </div>
        )}

        {!sessionLoaded || loading ? (
          <StatePanel mode="loading" skeletonRows={2} />
        ) : !isAuthenticated ? (
          <div className="ba:flex ba:flex-col ba:items-center ba:gap-3 ba:rounded-lg ba:border ba:border-border ba:bg-muted/40 ba:p-4 ba:text-center">
            <p className="ba:text-xs ba:text-muted-foreground">{t.unauthenticatedHint}</p>
            <Button
              type="button"
              onClick={handleSignInRedirect}
              className="ba:inline-flex ba:h-9 ba:items-center ba:gap-1.5 ba:rounded-md ba:bg-primary ba:px-4 ba:text-xs ba:font-medium ba:text-primary-foreground ba:cursor-pointer"
            >
              <LogIn className="ba:size-3.5" aria-hidden="true" />
              <span>{t.signInToAccept}</span>
            </Button>
          </div>
        ) : completedState === "accepted" ? (
          <StatusText tone="nominal" label={t.invitationAccepted} className="ba:justify-center" />
        ) : completedState === "rejected" ? (
          <StatusText tone="neutral" label={t.invitationRejected} className="ba:justify-center" />
        ) : !resolvedInvitationId || !available || !invitation ? (
          <StatePanel
            mode="empty"
            title={t.invitationUnavailable}
            description={t.invitationUnavailableDesc}
          />
        ) : (
          <div className="ba:flex ba:flex-col ba:gap-3 ba:rounded-lg ba:border ba:border-border ba:bg-muted/40 ba:p-4">
            <div className="ba:flex ba:flex-wrap ba:items-center ba:justify-between ba:gap-2">
              <span className="ba:text-xs ba:text-muted-foreground">{t.role}</span>
              <div className="ba:flex ba:flex-wrap ba:gap-1">
                {roleNames.map((lbl, idx) => (
                  <Badge
                    key={idx}
                    variant="secondary"
                    className="ba:rounded-md ba:bg-secondary ba:px-2 ba:py-0.5 ba:text-xs"
                  >
                    {lbl}
                  </Badge>
                ))}
              </div>
            </div>
            <MetadataRow
              items={[
                { label: t.email, value: invitation.email },
                { label: t.expiresAt, value: formatIsoDateTime(invitation.expiresAt) },
                ...(user?.email
                  ? [{ label: locale === "en-US" ? "Signed in" : "当前账号", value: user.email }]
                  : []),
              ]}
            />
          </div>
        )}
      </CardContent>

      <CardFooter className={slot("footer", "ba:flex ba:gap-3 ba:border-t ba:border-border ba:px-6 ba:py-4")}>
        {isAuthenticated && !loading && !completedState && available && invitation ? (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={busyAction !== null}
              onClick={() => void handleReject()}
              className="ba:inline-flex ba:h-9 ba:flex-1 ba:items-center ba:justify-center ba:gap-1.5 ba:rounded-md ba:border ba:border-border ba:bg-background ba:text-xs ba:font-medium ba:cursor-pointer"
            >
              <X className="ba:size-3.5" aria-hidden="true" />
              <span>{t.rejectButton}</span>
            </Button>
            <Button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleAccept()}
              className="ba:inline-flex ba:h-9 ba:flex-1 ba:items-center ba:justify-center ba:gap-1.5 ba:rounded-md ba:bg-primary ba:text-xs ba:font-medium ba:text-primary-foreground ba:cursor-pointer"
            >
              <Check className="ba:size-3.5" aria-hidden="true" />
              <span>{t.acceptButton}</span>
            </Button>
          </>
        ) : (onReturnClick || redirectTo) && completedState !== null ? (
          <Button
            type="button"
            onClick={() => {
              if (onReturnClick) onReturnClick();
              else if (redirectTo) navigateTo(redirectTo);
            }}
            className="ba:h-9 ba:w-full ba:rounded-md ba:bg-primary ba:text-xs ba:font-medium ba:text-primary-foreground ba:cursor-pointer"
          >
            {t.returnHome}
          </Button>
        ) : null}
      </CardFooter>
    </Card>
  );
}
