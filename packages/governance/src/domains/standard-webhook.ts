/**
 * Standard Webhooks 出站签名、秘密加解密与 SSRF 安全投递公共助手（ADR-005 / M2）。
 * 供 sms-gateway.ts 与 tenant-webhooks.ts 共同复用，杜绝重复实现。
 */
import {
  AppError,
  assertResolvedPublicHost,
  createCloudflareDohResolver,
  isSafePublicUrl,
  type PoolContext,
} from "@idp/contracts";
import {
  decryptTotpSecret,
  derivePairwiseSub,
  encryptTotpSecret,
  generateRandomId,
  resolveSectorIdentifier,
} from "../crypto.ts";
import { validateOptionalHttpsUrl } from "../policy.ts";
import { toEpochMs, type GenericAdapter, type GovernancePluginOptions } from "../security.ts";
import { resolveClientSubject } from "../subject.ts";

const textEncoder = new TextEncoder();

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** 生成符合 Standard Webhooks 规范的密钥（whsec_<base64>） */
export function generateWebhookSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `whsec_${toBase64(bytes)}`;
}

const defaultCloudflareDohResolver = createCloudflareDohResolver();

function resolveEncryptionSecret(
  options: GovernancePluginOptions,
  fallbackSecret: string,
): string {
  const secret =
    fallbackSecret.trim() ||
    options.appSecret?.trim() ||
    options.pairwiseSecret?.trim() ||
    "";
  if (!secret) {
    throw new AppError("internal_error", "缺少治理密钥，无法加解密出站凭据");
  }
  return secret;
}

/** 对网关或 Webhook 密钥进行对称加密落库 */
export async function encryptStoredSecret(
  plain: string,
  options: GovernancePluginOptions,
  fallbackSecret: string,
): Promise<string> {
  if (options.twoFactorCrypto) {
    return `tfc:${await options.twoFactorCrypto.encrypt(plain)}`;
  }
  return encryptTotpSecret(plain, resolveEncryptionSecret(options, fallbackSecret));
}

/** 解密落库的网关或 Webhook 密钥 */
export async function decryptStoredSecret(
  stored: string | null | undefined,
  options: GovernancePluginOptions,
  fallbackSecret: string,
): Promise<string | null> {
  if (!stored) return null;
  if (stored.startsWith("tfc:") && options.twoFactorCrypto) {
    try {
      return await options.twoFactorCrypto.decrypt(stored.slice(4));
    } catch {
      return null;
    }
  }
  return decryptTotpSecret(stored, resolveEncryptionSecret(options, fallbackSecret));
}

function decodeWebhookSecretBytes(secret: string): Uint8Array<ArrayBuffer> {
  const trimmed = secret.trim();
  if (trimmed.startsWith("whsec_")) {
    try {
      return fromBase64(trimmed.slice(6));
    } catch {
      // ignore invalid base64
    }
  }
  return new Uint8Array(textEncoder.encode(trimmed));
}

/** 计算单条 Standard Webhooks v1 签名（`v1,<base64>`） */
export async function signStandardWebhookPayload(params: {
  secret: string;
  msgId: string;
  timestampSec: number;
  payloadJson: string;
}): Promise<string> {
  const keyBytes = decodeWebhookSecretBytes(params.secret);
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signedContent = `${params.msgId}.${params.timestampSec}.${params.payloadJson}`;
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, textEncoder.encode(signedContent)));
  return `v1,${toBase64(sig)}`;
}

/** 校验并规范化出站端点 URL（prod 强制 HTTPS 与公网 IP；dev 允许 localhost） */
export function validateOutboundEndpointUrl(
  rawUrl: unknown,
  options: GovernancePluginOptions,
  fieldLabel: string,
): string {
  const allowHttpLocalhost = (options.environment ?? "prod") === "dev";
  const validated = validateOptionalHttpsUrl(rawUrl, { allowHttpLocalhost, fieldLabel });
  if (!validated) {
    throw new AppError("invalid_request", `${fieldLabel} 不能为空且必须为合法安全 URL`);
  }
  return validated;
}

export interface SignedWebhookDeliveryResult {
  ok: boolean;
  statusCode?: number;
  latencyMs: number;
  errorReason?: string;
}

/** 执行带 Standard Webhooks 签名与 SSRF 防护的出站 POST 投递（禁止跟随 302） */
export async function executeSignedWebhookRequest(
  options: GovernancePluginOptions,
  params: {
    url: string;
    secret: string;
    prevSecret?: string | null;
    payloadJson: string;
    msgId?: string;
    timestampSec?: number;
    timeoutMs?: number;
  },
): Promise<SignedWebhookDeliveryResult> {
  const startMs = Date.now();
  const allowHttpLocalhost = (options.environment ?? "prod") === "dev";

  let parsed: URL;
  try {
    parsed = new URL(params.url);
  } catch {
    return { ok: false, latencyMs: 0, errorReason: "invalid_outbound_url" };
  }

  const isLocalDev =
    allowHttpLocalhost &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    !parsed.username &&
    !parsed.password &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  if (!isLocalDev && !isSafePublicUrl(params.url)) {
    return { ok: false, latencyMs: 0, errorReason: "blocked_private_or_insecure_url" };
  }
  if (!isLocalDev) {
    const dnsResolver = options.outboundDnsResolver ?? defaultCloudflareDohResolver;
    try {
      await assertResolvedPublicHost(parsed.hostname, dnsResolver);
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - startMs,
        errorReason: err instanceof Error ? err.message : "dns_ssrf_blocked",
      };
    }
  }

  const msgId = params.msgId || generateRandomId("msg", 12);
  const timestampSec = params.timestampSec ?? Math.floor(Date.now() / 1000);
  const sigPrimary = await signStandardWebhookPayload({
    secret: params.secret,
    msgId,
    timestampSec,
    payloadJson: params.payloadJson,
  });
  let signatureHeader = sigPrimary;
  if (params.prevSecret) {
    const sigPrev = await signStandardWebhookPayload({
      secret: params.prevSecret,
      msgId,
      timestampSec,
      payloadJson: params.payloadJson,
    });
    signatureHeader = `${sigPrimary} ${sigPrev}`;
  }

  const fetcher = options.outboundFetch ?? fetch;
  try {
    const res = await fetcher(params.url, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(params.timeoutMs ?? 8000),
      headers: {
        "Content-Type": "application/json",
        "webhook-id": msgId,
        "webhook-timestamp": String(timestampSec),
        "webhook-signature": signatureHeader,
      },
      body: params.payloadJson,
    });
    const latencyMs = Date.now() - startMs;
    await res.body?.cancel().catch(() => {});
    if (res.status >= 300 && res.status < 400) {
      return { ok: false, statusCode: res.status, latencyMs, errorReason: "redirect_blocked_ssrf" };
    }
    if (!res.ok) {
      return { ok: false, statusCode: res.status, latencyMs, errorReason: `http_${res.status}` };
    }
    return { ok: true, statusCode: res.status, latencyMs };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startMs,
      errorReason: err instanceof Error ? err.message : "network_error",
    };
  }
}

/** 解密 Webhook 主密钥及尚在重叠期内的旧密钥 */
export async function resolveWebhookSecrets(
  wh: {
    secretEnc: string;
    prevSecretEnc?: string | null;
    prevSecretExpiresAt?: Date | string | null;
  },
  options: GovernancePluginOptions,
  secretMaterial: string,
  nowMs = Date.now(),
): Promise<{ primarySecret: string | null; prevSecret: string | null }> {
  const primarySecret = await decryptStoredSecret(wh.secretEnc, options, secretMaterial);
  const prevValid =
    wh.prevSecretEnc && wh.prevSecretExpiresAt && toEpochMs(wh.prevSecretExpiresAt) > nowMs;
  const prevSecret = prevValid
    ? await decryptStoredSecret(wh.prevSecretEnc, options, secretMaterial)
    : null;
  return { primarySecret, prevSecret };
}

/** 按目标 Webhook 所属站点或池内唯一活跃站点派生与 OIDC 一致的 subject */
export async function resolveWebhookSubForHook(
  adapter: GenericAdapter,
  params: {
    userId: string;
    poolId: string;
    tenantId?: string | null;
    pairwiseSecret?: string | null;
    poolContext?: PoolContext;
    getPoolAdapter?: (poolId: string) => GenericAdapter;
    resolveSubjectForSite?: (target: {
      siteId: string | null;
      clientId: string | null;
    }) => Promise<string | null>;
  },
  targetSite: { id: string; clientId: string; tenantId?: string | null } | null,
): Promise<string | null> {
  if (params.resolveSubjectForSite) {
    return params.resolveSubjectForSite({
      siteId: targetSite?.id ?? null,
      clientId: targetSite?.clientId ?? null,
    });
  }
  const secret = params.pairwiseSecret?.trim() || "";
  if (targetSite?.clientId) {
    const resolved = await resolveClientSubject(adapter, {
      userId: params.userId,
      clientId: targetSite.clientId,
      pairwiseSecret: secret,
      poolContext: params.poolContext,
      getPoolAdapter: params.getPoolAdapter,
    });
    return resolved.sub;
  }
  if (!secret) return params.userId;
  if (!targetSite) {
    const poolSites = await adapter
      .findMany<{ clientId?: string | null; status?: string | null; deletedAt?: Date | string | null }>({
        model: "cidTenantSite",
        where: [{ field: "poolId", value: params.poolId }],
        limit: 100,
      })
      .catch(() => []);
    const activeSites = poolSites.filter((s) => !s.deletedAt && s.status !== "disabled");
    if (activeSites.length > 0 && activeSites.every((s) => Boolean(s.clientId))) {
      const subjects = await Promise.all(
        activeSites.map((s) =>
          resolveClientSubject(adapter, {
            userId: params.userId,
            clientId: s.clientId!,
            pairwiseSecret: secret,
            poolContext: params.poolContext,
            getPoolAdapter: params.getPoolAdapter,
          }),
        ),
      );
      if (subjects.every((r) => r.sub === params.userId)) {
        return params.userId;
      }
    }
  }
  const poolRow = await adapter
    .findOne<{ slug?: string | null; tenantId?: string | null }>({
      model: "cidUserPool",
      where: [{ field: "id", value: params.poolId }],
    })
    .catch(() => null);
  const effTenantId = params.tenantId ?? poolRow?.tenantId ?? null;
  const tenantRow = effTenantId
    ? await adapter
        .findOne<{ slug?: string | null }>({
          model: "cidTenant",
          where: [{ field: "id", value: effTenantId }],
        })
        .catch(() => null)
    : null;
  const sector = resolveSectorIdentifier({
    tenantSlug: tenantRow?.slug ?? params.poolContext?.tenantSlug,
    poolSlug: poolRow?.slug ?? params.poolContext?.poolSlug,
    redirectUri: params.poolContext?.baseURL || "https://localhost/callback",
    subScope: "pool",
  });
  return derivePairwiseSub(params.userId, sector, secret);
}
