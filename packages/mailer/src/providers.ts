/**
 * @idp/mailer — 多通道零依赖 HTTP 邮件适配器（Cloudflare Workers Free 兼容）
 *
 * 支持 5 类纯 fetch 事务邮件通道：
 * - resend:  Resend 官方 API 或 Resend 兼容 HTTP 网关（默认，向后兼容）
 * - brevo:   Brevo Transactional Email API v3（免费 300 封/天）
 * - mailjet: Mailjet Send API v3.1（免费 200 封/天，6,000 封/月）
 * - smtp2go: SMTP2GO Email Send API v3（免费 1,000 封/月）
 * - webhook: 自定义 HTTP Webhook 邮件中继（支持 Bearer 鉴权与 Idempotency-Key）
 */
import {
  AppError,
  isLocalhostHostname,
  isSafePublicUrl,
  sanitizeOptionalAppName,
} from "@idp/contracts";
import {
  formatMailFromHeader,
  isSyntheticEmail,
  isValidSenderEmail,
  renderMailTemplate,
  resolveMailDataWithBranding,
  sanitizeHeaderText,
  type MailBrandingDefaults,
  type MailMessage,
  type MailSendResult,
  type MailTemplate,
  type Mailer,
  type RenderedMail,
} from "./index.ts";

export const MAIL_PROVIDERS = [
  "resend",
  "brevo",
  "mailjet",
  "smtp2go",
  "webhook",
] as const;

export type MailProvider = (typeof MAIL_PROVIDERS)[number];

const MAIL_PROVIDER_SET = new Set<string>(MAIL_PROVIDERS);

/**
 * 解析事务邮件通道提供商：
 * - 未配置或空白时默认回退 `"resend"`；
 * - 忽略大小写与前后空白，仅允许白名单内的 5 种通道；
 * - 任何非法拼写直接抛出明确 Error（Fail-Closed）。
 */
export function resolveMailProvider(raw?: string): MailProvider {
  if (raw === undefined) {
    return "resend";
  }
  if (typeof raw !== "string") {
    throw new Error(
      `非法 MAIL_PROVIDER 配置: "${String(raw)}"，仅允许 ${MAIL_PROVIDERS.map((p) => `"${p}"`).join(" | ")}`,
    );
  }
  const normalized = raw.trim().toLowerCase();
  if (!normalized) {
    return "resend";
  }
  if (MAIL_PROVIDER_SET.has(normalized)) {
    return normalized as MailProvider;
  }
  throw new Error(
    `非法 MAIL_PROVIDER 配置: "${raw}"，仅允许 ${MAIL_PROVIDERS.map((p) => `"${p}"`).join(" | ")}`,
  );
}

export interface HttpMailerBaseOptions {
  from: string;
  appName?: string;
  brandName?: string;
  logoUrl?: string | null;
  hidePlatformBrand?: boolean;
  fetchImpl?: typeof fetch;
}

export interface ResendMailerOptions extends HttpMailerBaseOptions {
  apiKey: string;
  apiUrl?: string;
}

export interface BrevoMailerOptions extends HttpMailerBaseOptions {
  apiKey: string;
  apiUrl?: string;
}

export interface MailjetMailerOptions extends HttpMailerBaseOptions {
  apiKey: string;
  apiSecret: string;
  apiUrl?: string;
}

export interface Smtp2goMailerOptions extends HttpMailerBaseOptions {
  apiKey: string;
  apiUrl?: string;
}

export interface WebhookMailerOptions extends HttpMailerBaseOptions {
  apiUrl: string;
  apiKey?: string;
}

interface PreparedHttpMail {
  to: string;
  from: string;
  fromName: string;
  fromEmail: string;
  template: MailTemplate;
  rendered: RenderedMail;
  idempotencyKey?: string;
}

function extractEmailFromHeader(rawFrom: string): string | null {
  const match = rawFrom.match(/<([^>]+)>/);
  const candidate = match?.[1] ?? rawFrom;
  return isValidSenderEmail(candidate) ? sanitizeHeaderText(candidate).toLowerCase() : null;
}

function extractDisplayNameFromHeader(rawFrom: string): string | undefined {
  const angleIdx = rawFrom.indexOf("<");
  if (angleIdx <= 0) return undefined;
  let display = rawFrom.slice(0, angleIdx).trim();
  if (display.startsWith('"') && display.endsWith('"') && display.length >= 2) {
    display = display.slice(1, -1).replace(/\\(["\\])/g, "$1");
  }
  return sanitizeOptionalAppName(display);
}

const MAIL_REQUEST_TIMEOUT_MS = 8_000;
const MAX_ERROR_BODY_BYTES = 65_536;

function stripControlChars(value: string): string {
  return value.replace(/[\r\n\x00-\x1f\x7f]+/g, "").trim();
}

function encodeUtf8Base64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

/**
 * 校验出站邮件服务 API URL 安全性（复用 @idp/contracts 的 isSafePublicUrl）：
 * - 拒绝空串、非 URL 及携带 userinfo（username/password）的地址；
 * - 默认强制公网 HTTPS（阻断私网/回环/云元数据等 SSRF 目标）；
 * - 仅当 `allowHttpLocalhost: true` 时放行 localhost / 127.0.0.1 / [::1] 的 http/https 地址。
 */
export function assertSafeMailApiUrl(
  rawUrl: string,
  options: { allowHttpLocalhost?: boolean } = {},
): string {
  const trimmed = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!trimmed) {
    throw new AppError("invalid_request", "邮件 API URL 不能为空");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AppError("invalid_request", "邮件 API URL 格式非法");
  }
  if (parsed.username || parsed.password) {
    throw new AppError("invalid_request", "邮件 API URL 禁止携带凭据");
  }
  if (options.allowHttpLocalhost && isLocalhostHostname(parsed.hostname)) {
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    throw new AppError("invalid_request", "本地邮件 API URL 仅允许 http/https 协议");
  }
  if (!isSafePublicUrl(trimmed)) {
    throw new AppError("invalid_request", "邮件 API URL 必须为公网 HTTPS 地址且禁止私网/回环目标");
  }
  return parsed.toString();
}

async function drainAndCloseResponseBody(
  response: Response,
  maxBytes = MAX_ERROR_BODY_BYTES,
): Promise<void> {
  const body = response.body;
  if (!body) return;
  if (typeof body.getReader !== "function") {
    await body.cancel?.().catch(() => {
      // 忽略响应流取消异常，确保释放连接
    });
    return;
  }
  const reader = body.getReader();
  let readBytes = 0;
  try {
    while (readBytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      readBytes += value?.byteLength ?? 0;
    }
  } catch {
    // 忽略错误响应体读取异常，确保释放 Workers 连接槽位
  } finally {
    try {
      await reader.cancel();
    } catch {
      // 忽略流取消异常
    }
    try {
      reader.releaseLock();
    } catch {
      // 忽略锁释放异常
    }
  }
}

async function postMailJson(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  payload: unknown,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      redirect: "manual",
      signal: AbortSignal.timeout(MAIL_REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new AppError("internal_error", "邮件服务请求失败");
  }
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => {
      // 忽略重定向响应体取消异常
    });
    throw new AppError("internal_error", `邮件服务请求被重定向阻断（HTTP ${response.status}）`);
  }
  if (!response.ok) {
    await drainAndCloseResponseBody(response);
    throw new AppError("internal_error", `邮件发送失败（HTTP ${response.status}）`);
  }
  return response;
}

function createHttpMailerTransport(
  options: HttpMailerBaseOptions,
  deliver: (mail: PreparedHttpMail, fetchImpl: typeof fetch) => Promise<MailSendResult>,
): Mailer {
  const fetchImpl = options.fetchImpl ?? fetch;
  const brandingDefaults: MailBrandingDefaults = {
    defaultAppName: sanitizeOptionalAppName(options.appName),
    defaultBrandName: sanitizeOptionalAppName(options.brandName),
    defaultLogoUrl: options.logoUrl,
    hidePlatformBrand: options.hidePlatformBrand,
  };
  const fallbackFromEmail = extractEmailFromHeader(options.from) ?? "no-reply@auth.example.com";
  const fallbackFromName = extractDisplayNameFromHeader(options.from);

  return {
    async send(message: MailMessage): Promise<MailSendResult> {
      const to = message.to.trim();
      if (isSyntheticEmail(to)) {
        return { ok: false, skipped: "synthetic" };
      }
      if (!to) {
        throw new AppError("invalid_request", "收件人邮箱不能为空");
      }

      const effectiveData = resolveMailDataWithBranding(message.data, brandingDefaults);
      const rendered = renderMailTemplate(message.template, effectiveData, message.locale);
      const overrideFromName = sanitizeOptionalAppName(message.fromName ?? effectiveData.fromName);
      const overrideFromEmail = message.fromEmail ?? effectiveData.fromEmail;
      const effectiveFromEmail = isValidSenderEmail(overrideFromEmail)
        ? sanitizeHeaderText(overrideFromEmail).toLowerCase()
        : fallbackFromEmail;
      const effectiveFromName =
        overrideFromName ??
        fallbackFromName ??
        effectiveData.brandName ??
        effectiveData.appName ??
        "Account Security";
      const effectiveFrom =
        overrideFromName || isValidSenderEmail(overrideFromEmail)
          ? formatMailFromHeader(
              overrideFromName ||
                effectiveData.brandName ||
                effectiveData.appName ||
                "Account Security",
              effectiveFromEmail,
            )
          : options.from;

      const cleanFrom = stripControlChars(effectiveFrom) || "no-reply@auth.example.com";
      const cleanIdempotencyKey = message.idempotencyKey
        ? stripControlChars(message.idempotencyKey)
        : "";

      return deliver(
        {
          to,
          from: cleanFrom,
          fromName: effectiveFromName,
          fromEmail: effectiveFromEmail,
          template: message.template,
          rendered,
          ...(cleanIdempotencyKey ? { idempotencyKey: cleanIdempotencyKey } : {}),
        },
        fetchImpl,
      );
    },
  };
}

export function createResendMailer(options: ResendMailerOptions): Mailer {
  const apiUrl = options.apiUrl ?? "https://api.resend.com/emails";
  return createHttpMailerTransport(options, async (mail, fetchImpl) => {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${options.apiKey}`,
      "Content-Type": "application/json",
    };
    if (mail.idempotencyKey) {
      headers["Idempotency-Key"] = mail.idempotencyKey;
    }
    const response = await postMailJson(fetchImpl, apiUrl, headers, {
      from: mail.from,
      to: [mail.to],
      subject: mail.rendered.subject,
      text: mail.rendered.text,
      html: mail.rendered.html,
    });
    const body = (await response.json().catch(() => null)) as { id?: string } | null;
    return { ok: true, id: body?.id ?? "resend-accepted" };
  });
}

export function createBrevoMailer(options: BrevoMailerOptions): Mailer {
  const apiUrl = options.apiUrl?.trim() || "https://api.brevo.com/v3/smtp/email";
  return createHttpMailerTransport(options, async (mail, fetchImpl) => {
    const response = await postMailJson(
      fetchImpl,
      apiUrl,
      {
        "api-key": options.apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      {
        sender: { name: mail.fromName, email: mail.fromEmail },
        to: [{ email: mail.to }],
        subject: mail.rendered.subject,
        textContent: mail.rendered.text,
        htmlContent: mail.rendered.html,
      },
    );
    const body = (await response.json().catch(() => null)) as {
      messageId?: string;
      id?: string;
    } | null;
    return { ok: true, id: String(body?.messageId ?? body?.id ?? "brevo-accepted") };
  });
}

export function createMailjetMailer(options: MailjetMailerOptions): Mailer {
  const apiUrl = options.apiUrl?.trim() || "https://api.mailjet.com/v3.1/send";
  const basicToken = encodeUtf8Base64(`${options.apiKey}:${options.apiSecret}`);
  return createHttpMailerTransport(options, async (mail, fetchImpl) => {
    const response = await postMailJson(
      fetchImpl,
      apiUrl,
      {
        Authorization: `Basic ${basicToken}`,
        "Content-Type": "application/json",
      },
      {
        Messages: [
          {
            From: { Email: mail.fromEmail, Name: mail.fromName },
            To: [{ Email: mail.to }],
            Subject: mail.rendered.subject,
            TextPart: mail.rendered.text,
            HTMLPart: mail.rendered.html,
          },
        ],
      },
    );
    const body = (await response.json().catch(() => null)) as {
      Messages?: Array<{
        Status?: string;
        To?: Array<{ MessageUUID?: string; MessageID?: string | number }>;
      }>;
    } | null;
    const first = body?.Messages?.[0];
    if (first?.Status && first.Status.toLowerCase() === "error") {
      throw new AppError("internal_error", "邮件发送失败（Mailjet 拒绝投递）");
    }
    const id = first?.To?.[0]?.MessageUUID ?? first?.To?.[0]?.MessageID ?? "mailjet-accepted";
    return { ok: true, id: String(id) };
  });
}

export function createSmtp2goMailer(options: Smtp2goMailerOptions): Mailer {
  const apiUrl = options.apiUrl?.trim() || "https://api.smtp2go.com/v3/email/send";
  return createHttpMailerTransport(options, async (mail, fetchImpl) => {
    const response = await postMailJson(
      fetchImpl,
      apiUrl,
      { "Content-Type": "application/json" },
      {
        api_key: options.apiKey,
        sender: mail.from,
        to: [mail.to],
        subject: mail.rendered.subject,
        text_body: mail.rendered.text,
        html_body: mail.rendered.html,
      },
    );
    const body = (await response.json().catch(() => null)) as {
      request_id?: string;
      data?: { email_id?: string; succeeded?: number; failed?: number; error?: string };
    } | null;
    if (
      body?.data?.error ||
      (typeof body?.data?.failed === "number" && body.data.failed > 0 && !body.data.succeeded)
    ) {
      throw new AppError("internal_error", "邮件发送失败（SMTP2GO 拒绝投递）");
    }
    return { ok: true, id: String(body?.data?.email_id ?? body?.request_id ?? "smtp2go-accepted") };
  });
}

export function createWebhookMailer(options: WebhookMailerOptions): Mailer {
  const apiUrl = options.apiUrl?.trim() ?? "";
  const apiKey = options.apiKey?.trim() || undefined;
  return createHttpMailerTransport(options, async (mail, fetchImpl) => {
    if (!apiUrl) {
      throw new AppError("internal_error", "发信服务未配置，无法投递邮件");
    }
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    if (mail.idempotencyKey) headers["Idempotency-Key"] = mail.idempotencyKey;
    const response = await postMailJson(fetchImpl, apiUrl, headers, {
      from: mail.from,
      fromName: mail.fromName,
      fromEmail: mail.fromEmail,
      to: mail.to,
      template: mail.template,
      locale: mail.rendered.locale,
      subject: mail.rendered.subject,
      text: mail.rendered.text,
      html: mail.rendered.html,
    });
    const body = (await response.json().catch(() => null)) as {
      id?: string | number;
      messageId?: string;
    } | null;
    return { ok: true, id: String(body?.id ?? body?.messageId ?? "webhook-accepted") };
  });
}
