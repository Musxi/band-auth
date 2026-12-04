/**
 * 企业管理、组织、联邦 SSO、SCIM、Stripe Webhook 及扩展插件装配模块。
 */
import type { BetterAuthPlugin } from "@better-auth/core";
import {
  bearer,
  customSession,
  deviceAuthorization,
  oneTimeToken,
  openAPI,
  organization,
  type OrganizationOptions,
} from "better-auth/plugins";
import { defaultAc, defaultRoles } from "better-auth/plugins/organization/access";
import { apiKey } from "@better-auth/api-key";
import { electron } from "@better-auth/electron";
import { scim } from "@better-auth/scim";
import { sso } from "@better-auth/sso";
import { stripe } from "@better-auth/stripe";
import { AppError } from "@idp/contracts";
import { sha256Base64Url } from "@idp/governance";
import { isSyntheticEmail, type Mailer } from "@idp/mailer";
import { ALL_CAPABILITIES_ENABLED, type PlatformCapabilities } from "./capabilities.ts";
import type { AuthEnv, BuildAuthOptionsConfig } from "./env.ts";

function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function buildDefaultStripeWebhookClient() {
  return {
    webhooks: {
      async constructEventAsync(payload: string | ArrayBuffer, sigHeader: string, secret: string) {
        const rawText = typeof payload === "string" ? payload : new TextDecoder().decode(payload);
        const parts = Object.fromEntries(
          String(sigHeader || "")
            .split(",")
            .map((kv) => kv.split("="))
            .filter((p) => p.length === 2)
            .map(([k, v]) => [k!.trim(), v!.trim()]),
        );
        if (!parts.t || !parts.v1) {
          throw new Error("Invalid stripe-signature header");
        }
        const timestampSec = Number(parts.t);
        const nowSec = Math.floor(Date.now() / 1000);
        if (!Number.isInteger(timestampSec) || Math.abs(nowSec - timestampSec) > 300) {
          throw new Error("Stripe webhook timestamp outside tolerance");
        }
        const key = await crypto.subtle.importKey(
          "raw",
          new TextEncoder().encode(secret),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign"],
        );
        const mac = await crypto.subtle.sign(
          "HMAC",
          key,
          new TextEncoder().encode(`${parts.t}.${rawText}`),
        );
        const expectedHex = Array.from(new Uint8Array(mac))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
        if (!constantTimeHexEqual(expectedHex, parts.v1.toLowerCase())) {
          throw new Error("Invalid stripe webhook signature");
        }
        return JSON.parse(rawText) as { id: string; type: string; data: unknown };
      },
    },
  } as unknown;
}

export function buildEnterprisePreGovernancePlugins(
  env: AuthEnv,
  capabilities: PlatformCapabilities,
  config?: BuildAuthOptionsConfig,
  runtimeContext?: {
    mailer?: Mailer;
    inviteBaseUrl?: string;
  },
): BetterAuthPlugin[] {
  const plugins: BetterAuthPlugin[] = [];

  if (capabilities.organization) {
    const fallbackInviteBaseUrl = env.BETTER_AUTH_URL
      ? `${env.BETTER_AUTH_URL.replace(/\/$/, "")}/accept-invitation`
      : "/accept-invitation";
    const inviteBaseUrl = (runtimeContext?.inviteBaseUrl || fallbackInviteBaseUrl).replace(/\/$/, "");
    const poolMailer = runtimeContext?.mailer;
    plugins.push(
      organization({
        ac: defaultAc as unknown as OrganizationOptions["ac"],
        roles: defaultRoles,
        teams: { enabled: true },
        dynamicAccessControl: { enabled: true },
        ...(poolMailer
          ? {
              sendInvitationEmail: async (data) => {
                if (isSyntheticEmail(data.email)) return;
                const inviteUrl = `${inviteBaseUrl}?invitationId=${encodeURIComponent(data.id)}`;
                await poolMailer.send({
                  to: data.email,
                  template: "tenant_invite",
                  data: {
                    url: inviteUrl,
                    tenantName: data.organization.name,
                    userName: data.email,
                  },
                });
              },
            }
          : {}),
      }),
    );
  }
  if (capabilities.sso) {
    plugins.push(sso());
  }
  if (capabilities.apiKey) {
    plugins.push(
      apiKey([
        { configId: "default", references: "user" },
        { configId: "organization", references: "organization" },
      ]),
    );
  }
  if (capabilities.deviceAuthorization) {
    plugins.push(deviceAuthorization({ verificationUri: "/device" }));
  }
  if (capabilities.bearer) {
    plugins.push(bearer());
  }
  if (capabilities.openAPI) {
    plugins.push(openAPI());
  }
  if (capabilities.oneTimeToken) {
    plugins.push(oneTimeToken());
  }
  if (capabilities.electron) {
    plugins.push(electron());
  }

  if (capabilities.stripe) {
    const webhookSecret = env.STRIPE_WEBHOOK_SECRET?.trim() || "";
    const isSchemaInspection = config?.capabilities === ALL_CAPABILITIES_ENABLED;
    if (!webhookSecret && env.STRIPE_CLIENT && !isSchemaInspection && env.ENVIRONMENT !== "dev") {
      throw new AppError("internal_error", "启用 Stripe 能力时必须配置 STRIPE_WEBHOOK_SECRET");
    }
    if (webhookSecret || isSchemaInspection || (env.STRIPE_CLIENT && env.ENVIRONMENT === "dev")) {
      const effectiveSecret =
        webhookSecret || `whsec_ephemeral_${crypto.randomUUID().replace(/-/g, "")}`;
      const client = env.STRIPE_CLIENT ?? buildDefaultStripeWebhookClient();
      plugins.push(
        stripe({
          stripeClient: client as never,
          stripeWebhookSecret: effectiveSecret,
        }),
      );
    }
  }

  if (capabilities.customSession) {
    plugins.push(
      customSession(async ({ user, session }) => {
        const u = user as Record<string, unknown>;
        const s = session as Record<string, unknown>;
        return {
          user,
          session,
          extensions: {
            displayRole: typeof u.role === "string" ? u.role : "user",
            impersonatedBy: typeof s.impersonatedBy === "string" ? s.impersonatedBy : null,
            locale: typeof u.locale === "string" ? u.locale : "zh-CN",
            department: typeof u.department === "string" ? u.department : null,
          },
        };
      }),
    );
  }

  return plugins;
}

export function buildScimPostGovernancePlugin(env: AuthEnv): BetterAuthPlugin {
  const rawSecret = env.PAIRWISE_SECRET?.trim() || env.BETTER_AUTH_SECRET?.trim() || "";
  if (!rawSecret && (env.ENVIRONMENT ?? "prod") !== "dev") {
    throw new Error("[idp/auth] SCIM requires PAIRWISE_SECRET or BETTER_AUTH_SECRET to be configured");
  }
  const scimSecret = (rawSecret || "dev-ephemeral-scim-secret-32chars").padEnd(32, "0");

  return scim({
    connections: [],
    managedConnections: {
      credentialHashSecret: scimSecret,
    },
    authentication: {
      verifyBearerToken: async ({ token }, { database }) => {
        const tokenHash = await sha256Base64Url(token);
        const row = await database.findOne<{
          id: string;
          tenantId: string;
          connectionId: string;
          scopesJson: string;
          enabled: boolean | number;
          revokedAt?: string | Date | null;
        }>({
          model: "cidScimTenantToken",
          where: [{ field: "tokenHash", value: tokenHash }],
        });
        if (!row || !row.enabled || row.revokedAt) {
          return null;
        }
        let scopes: Array<
          "scim.users.read" | "scim.users.write" | "scim.groups.read" | "scim.groups.write"
        > = ["scim.users.read", "scim.users.write", "scim.groups.read", "scim.groups.write"];
        try {
          const parsed = JSON.parse(row.scopesJson);
          if (Array.isArray(parsed) && parsed.length > 0) {
            scopes = parsed;
          }
        } catch {
          // keep default scopes
        }
        return {
          connection: {
            id: row.connectionId,
            provisioningDomainId: row.tenantId,
          },
          credentialId: row.id,
          scopes,
        };
      },
    },
  });
}
