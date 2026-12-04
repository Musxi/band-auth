/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import type { JSX } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@idp/ui";
import { useBandAuth, useSession } from "../auth-context.js";
import { resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { cardStyle } from "../styles.js";

export interface AvatarCardProps {
  className?: string;
  classNames?: BandAuthClassNames;
}

function getInitials(name?: string | null, email?: string | null): string {
  const source = (name || email || "U").trim();
  return source.slice(0, 1).toUpperCase();
}

/**
 * 头像展示卡片：呈现用户当前头像或首字母标识。
 */
export function AvatarCard({ className, classNames }: AvatarCardProps): JSX.Element {
  const { localization, classNames: providerClassNames } = useBandAuth();
  const { user } = useSession();
  const t = localization.account;

  const slot = (nameKey: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(nameKey, base, providerClassNames, classNames);

  return (
    <Card data-band-auth-avatar-card="" className={slot("card", className)} style={{ ...cardStyle, maxWidth: "100%" }}>
      <CardHeader className={slot("header")} style={{ marginBottom: "0.75rem" }}>
        <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>
          {t.avatarTitle}
        </CardTitle>
        <CardDescription className={slot("description")} style={{ margin: "0.25rem 0 0", fontSize: "0.8125rem", color: "var(--idp-muted)" }}>
          {t.avatarHint}
        </CardDescription>
      </CardHeader>
      <CardContent className={slot("content")} style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
        {user?.image ? (
          <img
            src={user.image}
            alt={user.name || "Avatar"}
            className={slot("avatar")}
            style={{ width: "3rem", height: "3rem", borderRadius: "9999px", objectFit: "cover" }}
          />
        ) : (
          <span
            aria-hidden="true"
            className={slot("avatar")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: "3rem",
              height: "3rem",
              borderRadius: "9999px",
              fontSize: "1.125rem",
              fontWeight: 600,
              backgroundColor: "var(--idp-primary, #18181b)",
              color: "var(--idp-primary-foreground, #fafafa)",
            }}
          >
            {getInitials(user?.name, user?.email)}
          </span>
        )}
        <div>
          <div style={{ fontWeight: 600, fontSize: "0.9375rem" }}>{user?.name || "—"}</div>
          {user?.email && (
            <div style={{ fontSize: "0.8125rem", color: "var(--idp-muted)" }}>{user.email}</div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
