/**
 * @zeph/mailer — 平台发信服务层（FR-B57）
 *
 * 职责：
 * - 统一拦截合成邮箱（@no-reply.zeph-auth.internal），保证零发信、不进外部 provider；
 * - 提供标准邮件模板渲染（严格 HTML 转义，正文严禁包含明文密码）；
 * - 生产走 Resend HTTP API（Workers 原生 fetch），开发/测试走 OutboxSink，未配置时 fail closed。
 */
import { ZephError } from "@zeph/contracts";

export const SYNTHETIC_EMAIL_DOMAIN = "@no-reply.zeph-auth.internal";

export function isSyntheticEmail(email: unknown): boolean {
  if (typeof email !== "string") return false;
  return email.trim().toLowerCase().endsWith(SYNTHETIC_EMAIL_DOMAIN);
}

export type MailTemplate =
  | "verify_email"
  | "reset_password"
  | "two_factor_otp"
  | "tenant_invite";

export interface MailTemplateData {
  url?: string;
  code?: string;
  userName?: string;
  tenantName?: string;
  expiresMinutes?: number;
}

export interface MailMessage {
  to: string;
  template: MailTemplate;
  data: MailTemplateData;
  idempotencyKey?: string;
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

function wrapHtml(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<body style="margin:0;padding:24px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#18181b;">
  <div style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:8px;padding:24px;">
    <h2 style="margin:0 0 12px;font-size:18px;font-weight:600;">${escapeHtml(title)}</h2>
    ${bodyHtml}
    <p style="margin:20px 0 0;font-size:12px;color:#71717a;">此邮件由 Zeph Auth 统一身份平台发送，如非本人操作请忽略。</p>
  </div>
</body>
</html>`;
}

export function renderMailTemplate(
  template: MailTemplate,
  data: MailTemplateData,
): RenderedMail {
  const greeting = data.userName ? `${data.userName}，你好：` : "你好：";
  const safeGreeting = escapeHtml(greeting);
  const safeUrl = sanitizeActionUrl(data.url);

  switch (template) {
    case "verify_email": {
      if (!safeUrl) {
        throw new ZephError("invalid_request", "验证邮件缺少合法链接");
      }
      const subject = "验证你的 Zeph Auth 邮箱";
      const text = `${greeting}\n\n请打开以下链接完成邮箱验证：\n${safeUrl}\n`;
      const html = wrapHtml(
        subject,
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${safeGreeting}</p>
         <p style="margin:0 0 16px;font-size:14px;line-height:1.6;">请点击下方按钮完成邮箱验证：</p>
         <p style="margin:0 0 16px;"><a href="${escapeHtml(safeUrl)}" style="display:inline-block;padding:10px 18px;background:#18181b;color:#ffffff;text-decoration:none;border-radius:6px;font-size:14px;">验证邮箱</a></p>
         <p style="margin:0;font-size:12px;color:#71717a;word-break:break-all;">${escapeHtml(safeUrl)}</p>`,
      );
      return { subject, text, html };
    }

    case "reset_password": {
      if (!safeUrl) {
        throw new ZephError("invalid_request", "重置密码邮件缺少合法链接");
      }
      const ttl = data.expiresMinutes ?? 60;
      const subject = "重置你的 Zeph Auth 登录密码";
      const text = `${greeting}\n\n你请求了重置密码（链接 ${ttl} 分钟内有效）：\n${safeUrl}\n`;
      const html = wrapHtml(
        subject,
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${safeGreeting}</p>
         <p style="margin:0 0 16px;font-size:14px;line-height:1.6;">我们收到了重置密码请求。请点击下方按钮设置新密码（链接 ${ttl} 分钟内有效）：</p>
         <p style="margin:0 0 16px;"><a href="${escapeHtml(safeUrl)}" style="display:inline-block;padding:10px 18px;background:#18181b;color:#ffffff;text-decoration:none;border-radius:6px;font-size:14px;">重置密码</a></p>
         <p style="margin:0;font-size:12px;color:#71717a;word-break:break-all;">${escapeHtml(safeUrl)}</p>`,
      );
      return { subject, text, html };
    }

    case "two_factor_otp": {
      const code = data.code?.trim();
      if (!code) {
        throw new ZephError("invalid_request", "二次验证邮件缺少验证码");
      }
      const ttl = data.expiresMinutes ?? 5;
      const subject = "你的 Zeph Auth 安全验证码";
      const text = `${greeting}\n\n你的验证码为：${code}（${ttl} 分钟内有效，请勿告知他人）。\n`;
      const html = wrapHtml(
        subject,
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${safeGreeting}</p>
         <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">你的安全验证码如下（${ttl} 分钟内有效）：</p>
         <div style="padding:12px 16px;background:#f4f4f5;border-radius:6px;font-size:22px;font-weight:700;letter-spacing:4px;text-align:center;">${escapeHtml(code)}</div>`,
      );
      return { subject, text, html };
    }

    case "tenant_invite": {
      if (!safeUrl) {
        throw new ZephError("invalid_request", "邀请邮件缺少合法链接");
      }
      const org = data.tenantName?.trim() || "合作机构";
      const subject = `来自 ${org} 的统一身份访问邀请`;
      const text = `${greeting}\n\n${org} 邀请你通过 Zeph Auth 确认访问权限：\n${safeUrl}\n`;
      const html = wrapHtml(
        subject,
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${safeGreeting}</p>
         <p style="margin:0 0 16px;font-size:14px;line-height:1.6;"><strong>${escapeHtml(org)}</strong> 邀请你加入并完成身份确认：</p>
         <p style="margin:0 0 16px;"><a href="${escapeHtml(safeUrl)}" style="display:inline-block;padding:10px 18px;background:#18181b;color:#ffffff;text-decoration:none;border-radius:6px;font-size:14px;">接受邀请</a></p>`,
      );
      return { subject, text, html };
    }
  }
}

export interface ResendMailerOptions {
  apiKey: string;
  from: string;
  fetchImpl?: typeof fetch;
  apiUrl?: string;
}

export function createResendMailer(options: ResendMailerOptions): Mailer {
  const fetchImpl = options.fetchImpl ?? fetch;
  const apiUrl = options.apiUrl ?? "https://api.resend.com/emails";

  return {
    async send(message: MailMessage): Promise<MailSendResult> {
      const to = message.to.trim();
      if (isSyntheticEmail(to)) {
        return { ok: false, skipped: "synthetic" };
      }
      if (!to) {
        throw new ZephError("invalid_request", "收件人邮箱不能为空");
      }

      const rendered = renderMailTemplate(message.template, message.data);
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
            from: options.from,
            to: [to],
            subject: rendered.subject,
            text: rendered.text,
            html: rendered.html,
          }),
        });
      } catch {
        throw new ZephError("internal_error", "邮件服务请求失败");
      }

      if (!response.ok) {
        throw new ZephError("internal_error", `邮件发送失败（HTTP ${response.status}）`);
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
  subject: string;
  text: string;
  html: string;
  data: MailTemplateData;
  sentAt: number;
}

export function createOutboxSinkMailer({ now = () => Date.now() }: { now?: () => number } = {}) {
  const messages: OutboxMailEntry[] = [];
  let calls = 0;

  const sink = {
    async send(message: MailMessage): Promise<MailSendResult> {
      const to = message.to.trim();
      if (isSyntheticEmail(to)) {
        return { ok: false, skipped: "synthetic" };
      }
      if (!to) {
        throw new ZephError("invalid_request", "收件人邮箱不能为空");
      }

      const rendered = renderMailTemplate(message.template, message.data);
      calls++;
      const entry: OutboxMailEntry = {
        id: `mail-${messages.length + 1}`,
        to,
        template: message.template,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
        data: { ...message.data },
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
      throw new ZephError("internal_error", "发信服务未配置，无法投递邮件");
    },
  };
}
