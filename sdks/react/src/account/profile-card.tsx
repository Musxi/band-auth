/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useEffect, useState, type FormEvent, type JSX } from "react";
import { resolveLocalizedError } from "../i18n.js";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label } from "@idp/ui/atoms";
import { useBandAuth, useSession } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import {
  alertErrorStyle,
  alertInfoStyle,
  inputStyle,
  panelBodyStyle,
  panelCardStyle,
  panelHeaderStyle,
  primaryButtonStyle,
} from "../styles.js";

export interface ProfileCardProps {
  onUpdate?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 个人基本资料卡片：修改显示名称。
 */
export function ProfileCard({
  onUpdate,
  onError,
  className,
  classNames,
}: ProfileCardProps): JSX.Element {
  const { client, refreshSession, localization, classNames: providerClassNames } = useBandAuth();
  const { user } = useSession();
  const t = localization.userProfile;

  const [name, setName] = useState(user?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ type: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (user?.name !== undefined) {
      setName(user.name);
    }
  }, [user?.name]);

  const slot = (nameKey: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(nameKey, base, providerClassNames, classNames);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setStatus(null);
    setBusy(true);
    try {
      await client.updateProfile({ name });
      setStatus({ type: "success", text: t.profileUpdated });
      await refreshSession();
      await onUpdate?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ type: "error", text: resolveLocalizedError(err, localization, t.profileUpdateFailed) });
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-band-auth-profile-card="" className={slot("card", className)} style={panelCardStyle}>
      <CardHeader className={slot("header")} style={panelHeaderStyle}>
        <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>
          {t.basicInfoTitle}
        </CardTitle>
        <CardDescription
          className={slot("description")}
          style={{ margin: "0.25rem 0 0", fontSize: "0.8125rem", color: "var(--muted-foreground, #5B677A)" }}
        >
          {t.profileDescription}
        </CardDescription>
      </CardHeader>
      <CardContent className={slot("content")} style={panelBodyStyle}>
        <form onSubmit={handleSubmit} style={{ display: "grid", gap: "0.625rem" }}>
          {status && (
            <div
              role={status.type === "error" ? "alert" : "status"}
              className={slot(status.type === "error" ? "error" : "notice")}
              style={status.type === "error" ? alertErrorStyle : alertInfoStyle}
            >
              {status.text}
            </div>
          )}
          <Label className={slot("label")} style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
            <span>{t.displayNameLabel}</span>
            <Input
              type="text"
              required
              maxLength={80}
              value={name}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
              className={slot("input")}
              style={inputStyle}
            />
          </Label>
          <Button
            type="submit"
            disabled={busy}
            className={cn(slot("primaryButton"), slot("button"))}
            style={primaryButtonStyle}
          >
            {busy ? t.savingProfile : t.saveProfile}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
