/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { buildEndpointUrl, parseBandAuthError } from "@band-auth/js";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Input,
  Label,
  MetadataRow,
  StatusText,
} from "@idp/ui";
import { CheckCircle2, Laptop, LogIn, ShieldCheck, XCircle } from "lucide-react";
import { useBandAuth, useSession } from "../auth-context.js";
import { resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { cardStyle } from "../styles.js";

export interface DeviceApprovalProps {
  /** 可选预设设备验证码（未传时自动读取 URL 查询串 `user_code`） */
  userCode?: string;
  /** 未登录时引导登录页路径（默认 `/login`） */
  signInUrl?: string;
  /** 审批完成后回跳路径 */
  redirectTo?: string;
  /** 自定义未登录点击登录处理函数 */
  onSignInClick?: (returnUrl: string) => void;
  /** 同意授权成功回调 */
  onApproved?: (userCode: string) => void | Promise<void>;
  /** 拒绝授权成功回调 */
  onDenied?: (userCode: string) => void | Promise<void>;
  /** 点击返回应用按钮回调 */
  onReturnClick?: () => void;
  /** 错误回调 */
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

type DeviceStep = "code" | "approval" | "approved" | "denied";

interface ClaimedDeviceInfo {
  user_code?: string;
  userCode?: string;
  client_id?: string;
  clientId?: string;
  scope?: string;
  status?: string;
}

function normalizeUserCode(raw: string): string {
  return raw.replace(/[\s-]+/g, "").trim().toUpperCase();
}

function formatUserCodeDisplay(normalized: string): string {
  if (normalized.length === 8) {
    return `${normalized.slice(0, 4)}-${normalized.slice(4)}`;
  }
  return normalized;
}

/**
 * OAuth 2.0 / RFC 8628 设备授权确认组件：
 * - 支持自动读取 URL `?user_code=...` 或手动输入配对码；
 * - 未登录时引导用户先登录并携带 `user_code` 回跳；
 * - 已登录时调用 `GET /device?user_code=...` 认领设备码与授权作用域，再调用 `client.device.approve` / `deny`。
 */
export function DeviceApproval({
  userCode: initialUserCodeProp,
  signInUrl = "/login",
  redirectTo,
  onSignInClick,
  onApproved,
  onDenied,
  onReturnClick,
  onError,
  className,
  classNames,
}: DeviceApprovalProps) {
  const {
    client,
    transport,
    locale,
    localization,
    navigate,
    classNames: providerClassNames,
  } = useBandAuth();
  const { loaded: sessionLoaded, isAuthenticated, user } = useSession();
  const t = localization.device;
  const isEn = locale === "en-US";

  const slot = (key: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(key, base, providerClassNames, classNames);

  const [codeInput, setCodeInput] = useState<string>(() => {
    if (initialUserCodeProp) return normalizeUserCode(initialUserCodeProp);
    if (typeof window !== "undefined") {
      const fromUrl = new URLSearchParams(window.location.search).get("user_code") ?? "";
      return normalizeUserCode(fromUrl);
    }
    return "";
  });
  const [step, setStep] = useState<DeviceStep>("code");
  const [claimedInfo, setClaimedInfo] = useState<ClaimedDeviceInfo | null>(null);
  const [busyAction, setBusyAction] = useState<"verify" | "approve" | "deny" | null>(null);
  const [errorText, setErrorText] = useState("");
  const autoClaimedCodeRef = useRef<string | null>(null);

  useEffect(() => {
    if (initialUserCodeProp) {
      setCodeInput(normalizeUserCode(initialUserCodeProp));
    }
  }, [initialUserCodeProp]);

  const buildReturnUrl = useCallback((normalizedCode: string) => {
    if (typeof window === "undefined") return "/device";
    const url = new URL(window.location.href);
    if (normalizedCode) {
      url.searchParams.set("user_code", normalizedCode);
    }
    return `${url.pathname}${url.search}`;
  }, []);

  const navigateTo = useCallback(
    (url: string) => {
      if (navigate) navigate(url);
      else if (typeof window !== "undefined") window.location.assign(url);
    },
    [navigate],
  );

  const redirectToSignIn = useCallback(
    (normalizedCode: string) => {
      const returnUrl = buildReturnUrl(normalizedCode);
      if (onSignInClick) {
        onSignInClick(returnUrl);
        return;
      }
      const sep = signInUrl.includes("?") ? "&" : "?";
      navigateTo(`${signInUrl}${sep}redirect=${encodeURIComponent(returnUrl)}`);
    },
    [buildReturnUrl, navigateTo, onSignInClick, signInUrl],
  );

  const verifyAndClaimCode = useCallback(
    async (rawCode: string) => {
      const normalized = normalizeUserCode(rawCode);
      if (!normalized) {
        setErrorText(isEn ? "Please enter a device verification code." : "请输入设备验证码");
        return;
      }

      if (sessionLoaded && !isAuthenticated) {
        redirectToSignIn(normalized);
        return;
      }

      setErrorText("");
      setBusyAction("verify");
      try {
        const url = buildEndpointUrl(client.baseUrl, "/device", { user_code: normalized });
        const headers: Record<string, string> = { Accept: "application/json" };
        if (transport?.kind === "widget") {
          const token = (await transport.getToken())?.trim();
          if (token) headers.Authorization = `Bearer ${token}`;
        }

        const response = await fetch(url, {
          method: "GET",
          headers,
          ...(transport?.kind === "widget" ? {} : { credentials: "include" as RequestCredentials }),
        });

        const parsed = (await response.json().catch(() => null)) as ClaimedDeviceInfo | null;
        if (!response.ok) {
          throw parseBandAuthError(response.status, parsed);
        }

        setClaimedInfo(parsed);
        if (parsed?.status === "approved") {
          setStep("approved");
        } else if (parsed?.status === "denied") {
          setStep("denied");
        } else {
          setStep("approval");
        }
      } catch (err) {
        const errObj = err instanceof Error ? err : new Error(String(err));
        setErrorText(
          errObj.message || (isEn ? "Invalid or expired device code." : "设备码无效或已过期"),
        );
        onError?.(errObj);
      } finally {
        setBusyAction(null);
      }
    },
    [client.baseUrl, isAuthenticated, isEn, onError, redirectToSignIn, sessionLoaded, transport],
  );

  useEffect(() => {
    if (!sessionLoaded || !isAuthenticated) return;
    if (typeof window === "undefined" && !initialUserCodeProp) return;

    const urlCode =
      initialUserCodeProp ??
      (typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("user_code")
        : null);
    const normalized = urlCode ? normalizeUserCode(urlCode) : "";
    if (!normalized || autoClaimedCodeRef.current === normalized) return;

    autoClaimedCodeRef.current = normalized;
    void verifyAndClaimCode(normalized);
  }, [initialUserCodeProp, isAuthenticated, sessionLoaded, verifyAndClaimCode]);

  async function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await verifyAndClaimCode(codeInput);
  }

  async function handleApprove() {
    const normalized = normalizeUserCode(
      claimedInfo?.user_code ?? claimedInfo?.userCode ?? codeInput,
    );
    if (!normalized || busyAction) return;
    setErrorText("");
    setBusyAction("approve");
    try {
      await client.device.approve({ userCode: normalized });
      setStep("approved");
      await onApproved?.(normalized);
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setErrorText(errObj.message || localization.common.unknownError);
      onError?.(errObj);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeny() {
    const normalized = normalizeUserCode(
      claimedInfo?.user_code ?? claimedInfo?.userCode ?? codeInput,
    );
    if (!normalized || busyAction) return;
    setErrorText("");
    setBusyAction("deny");
    try {
      await client.device.deny({ userCode: normalized });
      setStep("denied");
      await onDenied?.(normalized);
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setErrorText(errObj.message || localization.common.unknownError);
      onError?.(errObj);
    } finally {
      setBusyAction(null);
    }
  }

  const normalizedDisplayCode = normalizeUserCode(
    claimedInfo?.user_code ?? claimedInfo?.userCode ?? codeInput,
  );
  const scopes = (claimedInfo?.scope ?? "")
    .split(/[\s,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  const clientLabel = claimedInfo?.client_id ?? claimedInfo?.clientId;

  if (step === "approved" || step === "denied") {
    const approved = step === "approved";
    return (
      <Card
        data-band-auth-device=""
        data-status={step}
        className={slot("card", `ba:w-full ba:max-w-md ba:rounded-xl ba:border ba:border-border ba:bg-card ba:text-card-foreground ba:shadow-sm ${className ?? ""}`)}
        style={cardStyle}
      >
        <CardHeader className={slot("header", "ba:flex ba:flex-col ba:items-center ba:gap-3 ba:px-6 ba:pt-6 ba:text-center")}>
          {approved ? (
            <CheckCircle2 className="ba:size-10 ba:text-emerald-600" aria-hidden="true" />
          ) : (
            <XCircle className="ba:size-10 ba:text-destructive" aria-hidden="true" />
          )}
          <CardTitle className={slot("title", "ba:text-lg ba:font-semibold")}>
            {approved
              ? isEn
                ? "Device Authorized"
                : "设备授权成功"
              : isEn
                ? "Authorization Denied"
                : "已拒绝设备授权"}
          </CardTitle>
          <CardDescription className={slot("description", "ba:text-sm ba:text-muted-foreground")}>
            {approved ? t.approvedNotice : t.deniedNotice}
          </CardDescription>
        </CardHeader>
        <CardContent className={slot("content", "ba:px-6 ba:py-3 ba:text-center")}>
          <StatusText
            tone={approved ? "nominal" : "danger"}
            label={formatUserCodeDisplay(normalizedDisplayCode)}
            className="ba:justify-center ba:font-mono"
          />
        </CardContent>
        {(onReturnClick || redirectTo) && (
          <CardFooter className={slot("footer", "ba:px-6 ba:pb-6 ba:pt-2")}>
            <Button
              type="button"
              className={slot("primaryButton", "ba:w-full ba:h-9 ba:rounded-md ba:bg-primary ba:text-primary-foreground ba:text-sm ba:font-medium ba:cursor-pointer")}
              onClick={() => {
                if (onReturnClick) onReturnClick();
                else if (redirectTo) navigateTo(redirectTo);
              }}
            >
              {isEn ? "Return to application" : "返回应用"}
            </Button>
          </CardFooter>
        )}
      </Card>
    );
  }

  if (step === "approval" && isAuthenticated) {
    return (
      <Card
        data-band-auth-device=""
        data-status="approval"
        className={slot("card", `ba:w-full ba:max-w-md ba:rounded-xl ba:border ba:border-border ba:bg-card ba:text-card-foreground ba:shadow-sm ${className ?? ""}`)}
        style={cardStyle}
      >
        <CardHeader className={slot("header", "ba:flex ba:flex-col ba:gap-2 ba:px-6 ba:pt-6")}>
          <div className="ba:flex ba:items-center ba:gap-2">
            <Laptop className="ba:size-5 ba:text-primary" aria-hidden="true" />
            <CardTitle className={slot("title", "ba:text-lg ba:font-semibold")}>
              {isEn ? "Approve Device Access" : "确认授权此设备"}
            </CardTitle>
          </div>
          <CardDescription className={slot("description", "ba:text-sm ba:text-muted-foreground")}>
            {isEn
              ? "Confirm the pairing code matches the one displayed on your device."
              : "请核对以下配对码与您设备屏幕上显示的验证码是否一致。"}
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

          <div className="ba:rounded-lg ba:border ba:border-border ba:bg-muted/40 ba:p-4 ba:text-center">
            <p className="ba:text-xs ba:text-muted-foreground">{t.userCodeLabel}</p>
            <p className="ba:mt-1 ba:font-mono ba:text-2xl ba:font-bold ba:tracking-[0.2em] ba:tabular-nums">
              {formatUserCodeDisplay(normalizedDisplayCode)}
            </p>
          </div>

          <MetadataRow
            items={[
              {
                label: isEn ? "Signed in as" : "当前账号",
                value: user?.name ? `${user.name} (${user.email})` : user?.email,
              },
              ...(clientLabel
                ? [{ label: isEn ? "Client" : "应用标识", value: clientLabel, mono: true }]
                : []),
            ]}
          />

          {scopes.length > 0 && (
            <div className="ba:space-y-1.5">
              <div className="ba:flex ba:items-center ba:gap-1.5 ba:text-xs ba:font-medium ba:text-foreground">
                <ShieldCheck className="ba:size-3.5 ba:text-primary" aria-hidden="true" />
                <span>{isEn ? "Requested permissions" : "请求授权范围（Scope）"}</span>
              </div>
              <div className="ba:flex ba:flex-wrap ba:gap-1.5">
                {scopes.map((scopeItem) => (
                  <Badge
                    key={scopeItem}
                    variant="secondary"
                    className="ba:rounded-md ba:bg-secondary ba:px-2 ba:py-0.5 ba:text-xs ba:font-mono ba:text-secondary-foreground"
                  >
                    {scopeItem}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </CardContent>

        <CardFooter className={slot("footer", "ba:grid ba:grid-cols-2 ba:gap-3 ba:border-t ba:border-border ba:px-6 ba:py-4")}>
          <Button
            type="button"
            variant="outline"
            disabled={busyAction !== null}
            onClick={() => void handleDeny()}
            className={slot("outlineButton", "ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-border ba:bg-background ba:text-sm ba:font-medium ba:cursor-pointer")}
          >
            {busyAction === "deny" ? localization.common.loading : t.denyButton}
          </Button>
          <Button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleApprove()}
            className={slot("primaryButton", "ba:h-9 ba:w-full ba:rounded-md ba:bg-primary ba:text-primary-foreground ba:text-sm ba:font-medium ba:cursor-pointer")}
          >
            {busyAction === "approve" ? localization.common.loading : t.approveButton}
          </Button>
        </CardFooter>
      </Card>
    );
  }

  return (
    <Card
      data-band-auth-device=""
      data-status={sessionLoaded && !isAuthenticated ? "unauthenticated" : "code"}
      className={slot("card", `ba:w-full ba:max-w-md ba:rounded-xl ba:border ba:border-border ba:bg-card ba:text-card-foreground ba:shadow-sm ${className ?? ""}`)}
      style={cardStyle}
    >
      <CardHeader className={slot("header", "ba:flex ba:flex-col ba:gap-1.5 ba:px-6 ba:pt-6")}>
        <div className="ba:flex ba:items-center ba:gap-2">
          <Laptop className="ba:size-5 ba:text-primary" aria-hidden="true" />
          <CardTitle className={slot("title", "ba:text-lg ba:font-semibold")}>{t.title}</CardTitle>
        </div>
        <CardDescription className={slot("description", "ba:text-sm ba:text-muted-foreground")}>
          {t.subtitle}
        </CardDescription>
      </CardHeader>

      <CardContent className={slot("content", "ba:px-6 ba:py-4")}>
        <form onSubmit={handleFormSubmit} className="ba:flex ba:flex-col ba:gap-4">
          {errorText && (
            <div
              role="alert"
              className={slot("error", "ba:rounded-md ba:border ba:border-destructive/40 ba:bg-destructive/10 ba:px-3 ba:py-2 ba:text-xs ba:text-destructive")}
            >
              {errorText}
            </div>
          )}

          {sessionLoaded && !isAuthenticated && (
            <div
              className={slot("notice", "ba:flex ba:flex-col ba:gap-2 ba:rounded-md ba:border ba:border-border ba:bg-muted/50 ba:p-3 ba:text-xs ba:text-muted-foreground")}
            >
              <span>
                {isEn
                  ? "Sign in to your account to authorize this device."
                  : "请先登录账号，登录后将自动继续当前设备授权流程。"}
              </span>
              <Button
                type="button"
                variant="outline"
                onClick={() => redirectToSignIn(normalizeUserCode(codeInput))}
                className={slot("outlineButton", "ba:inline-flex ba:h-8 ba:items-center ba:justify-center ba:gap-1.5 ba:rounded-md ba:border ba:border-border ba:bg-background ba:px-3 ba:text-xs ba:font-medium ba:text-foreground ba:cursor-pointer")}
              >
                <LogIn className="ba:size-3.5" aria-hidden="true" />
                <span>{isEn ? "Sign in to continue" : "前往登录并回跳"}</span>
              </Button>
            </div>
          )}

          <div className="ba:flex ba:flex-col ba:gap-1.5">
            <Label htmlFor="band-auth-device-code" className={slot("label", "ba:text-xs ba:font-medium")}>
              {t.userCodeLabel}
            </Label>
            <Input
              id="band-auth-device-code"
              type="text"
              autoComplete="off"
              spellCheck={false}
              disabled={busyAction !== null}
              placeholder={t.userCodePlaceholder}
              value={codeInput}
              onChange={(e) => {
                setCodeInput(e.target.value.toUpperCase());
                if (errorText) setErrorText("");
              }}
              className={slot("input", "ba:h-10 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:text-center ba:font-mono ba:text-base ba:tracking-[0.18em] ba:uppercase")}
            />
          </div>

          <Button
            type="submit"
            disabled={busyAction !== null || !normalizeUserCode(codeInput)}
            className={slot("primaryButton", "ba:h-9 ba:w-full ba:rounded-md ba:bg-primary ba:text-primary-foreground ba:text-sm ba:font-medium ba:cursor-pointer")}
          >
            {busyAction === "verify" ? localization.common.loading : t.verifyButton}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
