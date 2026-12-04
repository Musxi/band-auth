/**
 * @idp/mailer — 平台发信服务层（FR-B57 / PLAN v1.6 P3）
 *
 * 职责：
 * - 统一拦截合成邮箱（@no-reply.idp.internal），保证零发信、不进外部 provider；
 * - 提供 10 类标准事务邮件模板（中英双语 + HTML / 纯文本，严格 HTML 转义，正文严禁包含明文密码）；
 * - 生产走 Resend HTTP API（Workers 原生 fetch），开发/测试走 OutboxSink，未配置时 fail closed；
 * - 支持 withMailAudit 包装：发信失败严格 fail closed 并落不可篡改审计。
 */
import { AppError, normalizeAppName, sanitizeOptionalAppName } from "@idp/contracts";

export const SYNTHETIC_EMAIL_DOMAIN = "@no-reply.idp.internal";

export function isSyntheticEmail(email: unknown): boolean {
  if (typeof email !== "string") return false;
  return email.trim().toLowerCase().endsWith(SYNTHETIC_EMAIL_DOMAIN);
}

export type MailLocale = "zh-CN" | "en-US";

export const MAIL_TEMPLATES = [
  "verify_email",
  "reset_password",
  "two_factor_otp",
  "tenant_invite",
  "email_change_verify",
  "email_changed_notice",
  "password_changed_notice",
  "account_deletion_requested",
  "account_deletion_cancelled",
  "account_deleted_notice",
] as const;

export type MailTemplate = (typeof MAIL_TEMPLATES)[number];

export interface MailTemplateData {
  url?: string;
  cancelUrl?: string;
  code?: string;
  userName?: string;
  tenantName?: string;
  newEmail?: string;
  oldEmail?: string;
  scheduledDeleteAt?: string;
  reason?: string;
  conflictMerge?: boolean;
  expiresMinutes?: number;
  locale?: MailLocale;
  appName?: string;
  /** 租户/用户池白标品牌名称（优先于平台默认名） */
  brandName?: string;
  /** 租户/用户池白标 Logo URL（仅允许 http/https） */
  logoUrl?: string | null;
  /** 为 true 时隐藏平台默认品牌，无显式品牌名时退回中性安全标题 */
  hidePlatformBrand?: boolean;
  /** 自定义发件人显示名称 */
  fromName?: string;
  /** 自定义发件人邮箱（须由调用方确认域名已校验后传入） */
  fromEmail?: string;
}

export interface MailMessage {
  to: string;
  template: MailTemplate;
  data: MailTemplateData;
  locale?: MailLocale;
  idempotencyKey?: string;
  fromName?: string;
  fromEmail?: string;
}

export type MailSendResult =
  | { ok: true; id: string }
  | { ok: false; skipped: "synthetic" };

export interface Mailer {
  send(message: MailMessage): Promise<MailSendResult>;
}

export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
  locale: MailLocale;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function sanitizeActionUrl(raw?: string): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

const RFC5322_DISPLAY_SPECIALS_RE = /["<>(),.:;@[\]\\]/;
const CLEAN_EMAIL_RE = /^[^\s<>@"'\\]+@[^\s<>@"'\\]+\.[^\s<>@"'\\]+$/;

export function sanitizeHeaderText(value: string): string {
  return value.replace(/[\r\n\x00-\x1f\x7f]+/g, " ").trim();
}

export function isValidSenderEmail(email: unknown): email is string {
  if (typeof email !== "string") return false;
  const cleaned = sanitizeHeaderText(email).toLowerCase();
  return CLEAN_EMAIL_RE.test(cleaned);
}

export function formatMailFromHeader(displayName: string, emailAddress: string): string {
  const safeEmail = isValidSenderEmail(emailAddress)
    ? sanitizeHeaderText(emailAddress).toLowerCase()
    : "no-reply@auth.example.com";
  const cleanedDisplay = sanitizeOptionalAppName(displayName) ?? "Account Security";
  const display = RFC5322_DISPLAY_SPECIALS_RE.test(cleanedDisplay)
    ? `"${cleanedDisplay.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`
    : cleanedDisplay;
  return `${display} <${safeEmail}>`;
}

function resolveLocale(data: MailTemplateData, explicit?: MailLocale): MailLocale {
  const candidate = explicit ?? data.locale;
  return candidate === "en-US" ? "en-US" : "zh-CN";
}

function wrapHtml(
  title: string,
  bodyHtml: string,
  locale: MailLocale,
  appName: string,
  logoUrl?: string | null,
): string {
  const footer =
    locale === "en-US"
      ? `Sent by ${appName}. If you did not initiate this request, you can safely ignore this message.`
      : `此邮件由 ${appName} 发送，如非本人操作请忽略或立即联系管理员。`;
  const safeLogoUrl = sanitizeActionUrl(logoUrl ?? undefined);
  const logoHtml = safeLogoUrl
    ? `<div style="margin:0 0 16px;"><img src="${escapeHtml(safeLogoUrl)}" alt="${escapeHtml(appName)}" style="max-height:36px;max-width:180px;object-fit:contain;" /></div>\n    `
    : "";
  return `<!doctype html>
<html lang="${locale}">
<body style="margin:0;padding:24px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#18181b;">
  <div style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:8px;padding:24px;">
    ${logoHtml}<h2 style="margin:0 0 12px;font-size:18px;font-weight:600;">${escapeHtml(title)}</h2>
    ${bodyHtml}
    <p style="margin:20px 0 0;font-size:12px;color:#71717a;">${escapeHtml(footer)}</p>
  </div>
</body>
</html>`;
}

function renderButtonHtml(href: string, label: string): string {
  return `<p style="margin:0 0 16px;"><a href="${escapeHtml(href)}" style="display:inline-block;padding:10px 18px;background:#18181b;color:#ffffff;text-decoration:none;border-radius:6px;font-size:14px;">${escapeHtml(label)}</a></p>
         <p style="margin:0;font-size:12px;color:#71717a;word-break:break-all;">${escapeHtml(href)}</p>`;
}

export function renderMailTemplate(
  template: MailTemplate,
  data: MailTemplateData,
  explicitLocale?: MailLocale,
): RenderedMail {
  const locale = resolveLocale(data, explicitLocale);
  const explicitBrand = sanitizeOptionalAppName(data.brandName);
  const explicitApp = sanitizeOptionalAppName(data.appName);
  const appName =
    explicitBrand ??
    explicitApp ??
    (data.hidePlatformBrand
      ? locale === "en-US"
        ? "Account Security"
        : "账号安全中心"
      : normalizeAppName(undefined));
  const safeLogoUrl = data.logoUrl;
  const isEn = locale === "en-US";
  const cleanName = data.userName?.trim() || "";
  const greeting = isEn
    ? cleanName
      ? `Hello ${cleanName},`
      : "Hello,"
    : cleanName
      ? `${cleanName}，你好：`
      : "你好：";
  const safeGreeting = escapeHtml(greeting);
  const safeUrl = sanitizeActionUrl(data.url);
  const safeCancelUrl = sanitizeActionUrl(data.cancelUrl);

  switch (template) {
    case "verify_email": {
      if (!safeUrl) {
        throw new AppError("invalid_request", "验证邮件缺少合法链接");
      }
      const subject = isEn ? `Verify your ${appName} email` : `验证你的 ${appName} 邮箱`;
      const text = isEn
        ? `${greeting}\n\nPlease open the link below to verify your email address:\n${safeUrl}\n`
        : `${greeting}\n\n请打开以下链接完成邮箱验证：\n${safeUrl}\n`;
      const html = wrapHtml(
        subject,
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${safeGreeting}</p>
         <p style="margin:0 0 16px;font-size:14px;line-height:1.6;">${
           isEn
             ? "Please click the button below to verify your email address:"
             : "请点击下方按钮完成邮箱验证："
         }</p>
         ${renderButtonHtml(safeUrl, isEn ? "Verify Email" : "验证邮箱")}`,
        locale,
        appName,
        safeLogoUrl,
      );
      return { subject, text, html, locale };
    }

    case "reset_password": {
      if (!safeUrl) {
        throw new AppError("invalid_request", "重置密码邮件缺少合法链接");
      }
      const ttl = data.expiresMinutes ?? 60;
      const subject = isEn ? `Reset your ${appName} password` : `重置你的 ${appName} 登录密码`;
      const text = isEn
        ? `${greeting}\n\nWe received a request to reset your password (valid for ${ttl} minutes):\n${safeUrl}\n`
        : `${greeting}\n\n你请求了重置密码（链接 ${ttl} 分钟内有效）：\n${safeUrl}\n`;
      const html = wrapHtml(
        subject,
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${safeGreeting}</p>
         <p style="margin:0 0 16px;font-size:14px;line-height:1.6;">${
           isEn
             ? `We received a password reset request. Click the button below to set a new password (valid for ${ttl} minutes):`
             : `我们收到了重置密码请求。请点击下方按钮设置新密码（链接 ${ttl} 分钟内有效）：`
         }</p>
         ${renderButtonHtml(safeUrl, isEn ? "Reset Password" : "重置密码")}`,
        locale,
        appName,
        safeLogoUrl,
      );
      return { subject, text, html, locale };
    }

    case "two_factor_otp": {
      const code = data.code?.trim();
      if (!code) {
        throw new AppError("invalid_request", "二次验证邮件缺少验证码");
      }
      const ttl = data.expiresMinutes ?? 5;
      const subject = isEn ? `Your ${appName} verification code` : `你的 ${appName} 安全验证码`;
      const text = isEn
        ? `${greeting}\n\nYour security verification code is: ${code} (valid for ${ttl} minutes; do not share it with anyone).\n`
        : `${greeting}\n\n你的验证码为：${code}（${ttl} 分钟内有效，请勿告知他人）。\n`;
      const html = wrapHtml(
        subject,
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${safeGreeting}</p>
         <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${
           isEn
             ? `Your one-time verification code (valid for ${ttl} minutes):`
             : `你的安全验证码如下（${ttl} 分钟内有效）：`
         }</p>
         <div style="padding:12px 16px;background:#f4f4f5;border-radius:6px;font-size:22px;font-weight:700;letter-spacing:4px;text-align:center;">${escapeHtml(code)}</div>`,
        locale,
        appName,
        safeLogoUrl,
      );
      return { subject, text, html, locale };
    }

    case "tenant_invite": {
      if (!safeUrl) {
        throw new AppError("invalid_request", "邀请邮件缺少合法链接");
      }
      const org = data.tenantName?.trim() || (isEn ? "Partner Organization" : "合作机构");
      const subject = isEn
        ? `Access invitation from ${org} via ${appName}`
        : `来自 ${org} 的账号访问邀请`;
      const text = isEn
        ? `${greeting}\n\n${org} invited you to confirm your access via ${appName}:\n${safeUrl}\n`
        : `${greeting}\n\n${org} 邀请你通过 ${appName} 确认访问权限：\n${safeUrl}\n`;
      const html = wrapHtml(
        subject,
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${safeGreeting}</p>
         <p style="margin:0 0 16px;font-size:14px;line-height:1.6;">${
           isEn
             ? `<strong>${escapeHtml(org)}</strong> invited you to join and confirm your identity:`
             : `<strong>${escapeHtml(org)}</strong> 邀请你加入并完成身份确认：`
         }</p>
         ${renderButtonHtml(safeUrl, isEn ? "Accept Invitation" : "接受邀请")}`,
        locale,
        appName,
        safeLogoUrl,
      );
      return { subject, text, html, locale };
    }

    case "email_change_verify": {
      const code = data.code?.trim();
      if (!safeUrl && !code) {
        throw new AppError("invalid_request", "更改邮箱验证邮件缺少合法链接或确认口令");
      }
      const targetEmail = data.newEmail?.trim() || "";
      const ttl = data.expiresMinutes ?? 30;
      const isMerge = Boolean(data.conflictMerge);
      const subject = isEn
        ? isMerge
          ? `Confirm email ownership and account merge on ${appName}`
          : `Confirm your new email address on ${appName}`
        : isMerge
          ? `确认 ${appName} 邮箱归属与账号合并`
          : `验证你的新 ${appName} 邮箱地址`;
      const introText = isEn
        ? isMerge
          ? `A ${appName} account requested changing its email to ${targetEmail || "this address"}, which is already linked to an existing account. No automatic overwrite was performed. Use the confirmation token below within ${ttl} minutes ONLY if you own both accounts and agree to merge:`
          : `You requested changing your email address to ${targetEmail || "this address"}. Confirm within ${ttl} minutes:`
        : isMerge
          ? `有 ${appName} 账号申请将邮箱更改为 ${targetEmail || "此邮箱"}，该邮箱已关联现有账号。平台未做静默覆盖；仅当确认两个账号均归属本人且同意合并时，请在 ${ttl} 分钟内使用以下凭据确认：`
          : `你申请将账号邮箱更改为 ${targetEmail || "此邮箱"}，请在 ${ttl} 分钟内完成确认：`;
      const actionText = [safeUrl ? `Link: ${safeUrl}` : "", code ? `Token: ${code}` : ""]
        .filter(Boolean)
        .join("\n");
      const text = `${greeting}\n\n${introText}\n${actionText}\n`;
      const actionHtml = [
        safeUrl
          ? renderButtonHtml(
              safeUrl,
              isEn
                ? isMerge
                  ? "Confirm Ownership & Merge"
                  : "Confirm New Email"
                : isMerge
                  ? "确认归属并合并"
                  : "确认新邮箱",
            )
          : "",
        code
          ? `<div style="margin:12px 0;padding:12px 16px;background:#f4f4f5;border-radius:6px;font-family:monospace;font-size:14px;word-break:break-all;text-align:center;">${escapeHtml(code)}</div>`
          : "",
      ]
        .filter(Boolean)
        .join("");
      const html = wrapHtml(
        subject,
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${safeGreeting}</p>
         <p style="margin:0 0 16px;font-size:14px;line-height:1.6;">${escapeHtml(introText)}</p>
         ${actionHtml}`,
        locale,
        appName,
        safeLogoUrl,
      );
      return { subject, text, html, locale };
    }

    case "email_changed_notice": {
      const nextAddr = data.newEmail?.trim() || (isEn ? "a new email address" : "新邮箱");
      const subject = isEn ? `Your ${appName} email was updated` : `你的 ${appName} 邮箱已变更通知`;
      const bodyText = isEn
        ? `Your ${appName} account email has been changed to ${nextAddr}. If you did not make this change, contact your platform administrator immediately.`
        : `你的 ${appName} 账号邮箱已变更为 ${nextAddr}。如非本人操作，请立即联系平台管理员冻结账号。`;
      const text = `${greeting}\n\n${bodyText}\n`;
      const html = wrapHtml(
        subject,
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${safeGreeting}</p>
         <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${escapeHtml(bodyText)}</p>`,
        locale,
        appName,
        safeLogoUrl,
      );
      return { subject, text, html, locale };
    }

    case "password_changed_notice": {
      const subject = isEn ? `Your ${appName} password was changed` : `你的 ${appName} 登录密码已修改`;
      const bodyText = isEn
        ? `Your ${appName} password was recently changed. For your security, all other active device sessions have been signed out and connected sites have been notified.`
        : `你的 ${appName} 登录密码刚刚已修改。为保障账号安全，其他设备上的活跃会话已全部失效并已通知关联站点。`;
      const text = `${greeting}\n\n${bodyText}\n`;
      const html = wrapHtml(
        subject,
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${safeGreeting}</p>
         <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${escapeHtml(bodyText)}</p>`,
        locale,
        appName,
        safeLogoUrl,
      );
      return { subject, text, html, locale };
    }

    case "account_deletion_requested": {
      const deleteAt = data.scheduledDeleteAt?.trim() || (isEn ? "7 days from now" : "7 天后");
      const subject = isEn
        ? "Account deletion cooling-off period started"
        : `你的 ${appName} 账号已进入注销冷静期`;
      const bodyText = isEn
        ? `We received your request to delete your ${appName} account. Permanent deletion is scheduled for ${deleteAt}. During this cooling-off period, you can cancel the request at any time in your Account Center.`
        : `我们已收到你的账号注销申请。账号将于 ${deleteAt} 永久删除并写入 365 天防复活墓碑记录。在冷静期到期前，你可随时在自助中心撤销注销申请。`;
      const text = `${greeting}\n\n${bodyText}${safeCancelUrl ? `\n${safeCancelUrl}` : ""}\n`;
      const html = wrapHtml(
        subject,
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${safeGreeting}</p>
         <p style="margin:0 0 16px;font-size:14px;line-height:1.6;">${escapeHtml(bodyText)}</p>
         ${safeCancelUrl ? renderButtonHtml(safeCancelUrl, isEn ? "Cancel Deletion" : "前往撤销注销") : ""}`,
        locale,
        appName,
        safeLogoUrl,
      );
      return { subject, text, html, locale };
    }

    case "account_deletion_cancelled": {
      const subject = isEn
        ? "Account deletion request cancelled"
        : `你的 ${appName} 账号注销申请已撤销`;
      const bodyText = isEn
        ? "Your pending account deletion request has been cancelled during the cooling-off period. Your account remains active."
        : `你已在冷静期内成功撤销账号注销申请，你的 ${appName} 账号将继续正常保留使用。`;
      const text = `${greeting}\n\n${bodyText}\n`;
      const html = wrapHtml(
        subject,
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${safeGreeting}</p>
         <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${escapeHtml(bodyText)}</p>`,
        locale,
        appName,
        safeLogoUrl,
      );
      return { subject, text, html, locale };
    }

    case "account_deleted_notice": {
      const subject = isEn ? `Your ${appName} account has been deleted` : `你的 ${appName} 账号已永久注销`;
      const bodyText = isEn
        ? `Your ${appName} account has reached the end of its cooling-off period and has been permanently deleted. Associated sessions were revoked and anti-resurrection tombstones remain active for 365 days.`
        : `你的 ${appName} 账号冷静期已届满并完成永久删除。全部会话已失效并已向关联站点广播注销事件，标识防复活墓碑将保留 365 天。`;
      const text = `${greeting}\n\n${bodyText}\n`;
      const html = wrapHtml(
        subject,
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${safeGreeting}</p>
         <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${escapeHtml(bodyText)}</p>`,
        locale,
        appName,
        safeLogoUrl,
      );
      return { subject, text, html, locale };
    }
  }
}

export interface ResendMailerOptions {
  apiKey: string;
  from: string;
  appName?: string;
  brandName?: string;
  logoUrl?: string | null;
  hidePlatformBrand?: boolean;
  fetchImpl?: typeof fetch;
  apiUrl?: string;
}

interface MailBrandingDefaults {
  defaultAppName?: string;
  defaultBrandName?: string;
  defaultLogoUrl?: string | null;
  hidePlatformBrand?: boolean;
}

function resolveMailDataWithBranding(
  data: MailTemplateData,
  defaults: MailBrandingDefaults,
): MailTemplateData {
  const explicitBrandName = sanitizeOptionalAppName(data.brandName);
  const explicitAppName = sanitizeOptionalAppName(data.appName);
  const resolvedBrandName = explicitBrandName ?? defaults.defaultBrandName;
  const resolvedAppName = explicitAppName ?? resolvedBrandName ?? defaults.defaultAppName;
  const nextData: MailTemplateData = { ...data };
  if (resolvedAppName) {
    nextData.appName = resolvedAppName;
  } else {
    delete nextData.appName;
  }
  if (resolvedBrandName) {
    nextData.brandName = resolvedBrandName;
  } else if (data.brandName !== undefined) {
    delete nextData.brandName;
  }
  if (nextData.logoUrl === undefined && defaults.defaultLogoUrl !== undefined) {
    nextData.logoUrl = defaults.defaultLogoUrl;
  }
  if (nextData.hidePlatformBrand === undefined && defaults.hidePlatformBrand !== undefined) {
    nextData.hidePlatformBrand = defaults.hidePlatformBrand;
  }
  return nextData;
}

function extractEmailFromHeader(rawFrom: string): string | null {
  const match = rawFrom.match(/<([^>]+)>/);
  const candidate = match?.[1] ?? rawFrom;
  return isValidSenderEmail(candidate) ? sanitizeHeaderText(candidate).toLowerCase() : null;
}

export function createResendMailer(options: ResendMailerOptions): Mailer {
  const fetchImpl = options.fetchImpl ?? fetch;
  const apiUrl = options.apiUrl ?? "https://api.resend.com/emails";
  const brandingDefaults: MailBrandingDefaults = {
    defaultAppName: sanitizeOptionalAppName(options.appName),
    defaultBrandName: sanitizeOptionalAppName(options.brandName),
    defaultLogoUrl: options.logoUrl,
    hidePlatformBrand: options.hidePlatformBrand,
  };
  const fallbackFromEmail = extractEmailFromHeader(options.from) ?? "no-reply@auth.example.com";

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
      const rendered = renderMailTemplate(
        message.template,
        effectiveData,
        message.locale,
      );
      const overrideFromName = sanitizeOptionalAppName(
        message.fromName ?? effectiveData.fromName,
      );
      const overrideFromEmail = message.fromEmail ?? effectiveData.fromEmail;
      const effectiveFrom =
        overrideFromName || isValidSenderEmail(overrideFromEmail)
          ? formatMailFromHeader(
              overrideFromName ||
                effectiveData.brandName ||
                effectiveData.appName ||
                "Account Security",
              isValidSenderEmail(overrideFromEmail) ? overrideFromEmail : fallbackFromEmail,
            )
          : options.from;

      const headers: Record<string, string> = {
        Authorization: `Bearer ${options.apiKey}`,
        "Content-Type": "application/json",
      };
      if (message.idempotencyKey) {
        headers["Idempotency-Key"] = message.idempotencyKey;
      }

      let response: Response;
      try {
        response = await fetchImpl(apiUrl, {
          method: "POST",
          headers,
          body: JSON.stringify({
            from: effectiveFrom,
            to: [to],
            subject: rendered.subject,
            text: rendered.text,
            html: rendered.html,
          }),
        });
      } catch {
        throw new AppError("internal_error", "邮件服务请求失败");
      }

      if (!response.ok) {
        throw new AppError("internal_error", `邮件发送失败（HTTP ${response.status}）`);
      }

      const body = (await response.json().catch(() => null)) as { id?: string } | null;
      return { ok: true, id: body?.id ?? "resend-accepted" };
    },
  };
}

export interface OutboxMailEntry {
  id: string;
  to: string;
  template: MailTemplate;
  locale: MailLocale;
  subject: string;
  text: string;
  html: string;
  data: MailTemplateData;
  sentAt: number;
}

export function createOutboxSinkMailer({
  now = () => Date.now(),
  appName,
  brandName,
  logoUrl,
  hidePlatformBrand,
}: {
  now?: () => number;
  appName?: string;
  brandName?: string;
  logoUrl?: string | null;
  hidePlatformBrand?: boolean;
} = {}) {
  const messages: OutboxMailEntry[] = [];
  let calls = 0;
  const brandingDefaults: MailBrandingDefaults = {
    defaultAppName: sanitizeOptionalAppName(appName),
    defaultBrandName: sanitizeOptionalAppName(brandName),
    defaultLogoUrl: logoUrl,
    hidePlatformBrand,
  };

  const sink = {
    async send(message: MailMessage): Promise<MailSendResult> {
      const to = message.to.trim();
      if (isSyntheticEmail(to)) {
        return { ok: false, skipped: "synthetic" };
      }
      if (!to) {
        throw new AppError("invalid_request", "收件人邮箱不能为空");
      }

      const effectiveData = resolveMailDataWithBranding(message.data, brandingDefaults);
      const rendered = renderMailTemplate(
        message.template,
        effectiveData,
        message.locale,
      );
      calls++;
      const entry: OutboxMailEntry = {
        id: `mail-${messages.length + 1}`,
        to,
        template: message.template,
        locale: rendered.locale,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
        data: { ...effectiveData },
        sentAt: now(),
      };
      messages.push(entry);
      return { ok: true, id: entry.id };
    },

    list(): OutboxMailEntry[] {
      return messages.map((item) => ({ ...item, data: { ...item.data } }));
    },

    forAddress(address: string): OutboxMailEntry[] {
      return messages
        .filter((item) => item.to === address)
        .map((item) => ({ ...item, data: { ...item.data } }));
    },

    callCount(): number {
      return calls;
    },

    assertNeverSentTo(address: string): void {
      const hits = sink.forAddress(address);
      if (hits.length > 0) {
        throw new Error(`[mailer-sink] unexpected mail to ${address}: ${hits.length}`);
      }
    },

    clear(): void {
      messages.length = 0;
      calls = 0;
    },
  };

  return sink;
}

export function createFailClosedMailer(): Mailer {
  return {
    async send(message: MailMessage): Promise<MailSendResult> {
      if (isSyntheticEmail(message.to)) {
        return { ok: false, skipped: "synthetic" };
      }
      throw new AppError("internal_error", "发信服务未配置，无法投递邮件");
    },
  };
}

export interface MailAuditHook {
  onSendFailure?: (info: {
    to: string;
    template: MailTemplate;
    error: unknown;
  }) => Promise<void> | void;
}

/**
 * 发信失败审计装饰器（FR-B57）：
 * 发信异常时先回调审计钩子，再原样向上抛出，确保严格 fail closed。
 */
export function withMailAudit(mailer: Mailer, hook: MailAuditHook): Mailer {
  return {
    async send(message: MailMessage): Promise<MailSendResult> {
      try {
        return await mailer.send(message);
      } catch (error) {
        try {
          await hook.onSendFailure?.({
            to: message.to,
            template: message.template,
            error,
          });
        } catch {
          // 审计失败不掩盖原始发信失败
        }
        throw error;
      }
    },
  };
}
