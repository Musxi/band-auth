import test from "node:test";
import assert from "node:assert/strict";
import {
  assertSafeMailApiUrl,
  createBrevoMailer,
  createFailClosedMailer,
  createMailjetMailer,
  createResendMailer,
  createSmtp2goMailer,
  createWebhookMailer,
} from "../src/index.ts";

test("P0-1 assertSafeMailApiUrl 仅允许公网 HTTPS，allowHttpLocalhost 仅放行回环主机", () => {
  assert.equal(
    assertSafeMailApiUrl("https://api.resend.com/emails"),
    "https://api.resend.com/emails",
  );

  for (const blocked of [
    "",
    "not-a-url",
    "http://api.resend.com/emails",
    "https://user:pass@api.resend.com/emails",
    "https://localhost/mail",
    "https://127.0.0.1/mail",
    "https://[::1]/mail",
    "https://10.0.0.1/mail",
    "https://169.254.169.254/latest/meta-data",
    "https://192.168.1.10/mail",
  ]) {
    assert.throws(() => assertSafeMailApiUrl(blocked), /邮件 API URL/);
  }

  // allowHttpLocalhost=true 仅放行 localhost / 127.0.0.1 / [::1]
  for (const localOk of [
    "http://localhost:4100/mail",
    "http://127.0.0.1:4100/mail",
    "http://[::1]:4100/mail",
    "https://localhost:4100/mail",
  ]) {
    assert.ok(assertSafeMailApiUrl(localOk, { allowHttpLocalhost: true }));
  }

  for (const stillBlocked of [
    "http://example.com/mail",
    "http://169.254.169.254/latest/meta-data",
    "http://10.0.0.5/mail",
    "ftp://localhost/mail",
  ]) {
    assert.throws(
      () => assertSafeMailApiUrl(stillBlocked, { allowHttpLocalhost: true }),
      /邮件 API URL/,
    );
  }
});

test("P0-1 postMailJson 强制 redirect: manual、AbortSignal 超时与 3xx 立即 cancel 阻断", async () => {
  let capturedInit = null;
  let cancelCalled = false;

  const mockRedirectFetch = async (_url, init) => {
    capturedInit = init;
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("redirect body"));
      },
      cancel() {
        cancelCalled = true;
      },
    });
    return new Response(body, { status: 302, headers: { Location: "http://169.254.169.254/" } });
  };

  const mailer = createResendMailer({
    apiKey: "re_test_123",
    from: "Auth <no-reply@example.com>",
    fetchImpl: mockRedirectFetch,
  });

  await assert.rejects(
    () =>
      mailer.send({
        to: "alice@example.edu",
        template: "verify_email",
        data: { url: "https://auth.example.com/verify?token=1" },
      }),
    /重定向阻断（HTTP 302）/,
  );

  assert.equal(capturedInit?.redirect, "manual");
  assert.ok(capturedInit?.signal instanceof AbortSignal);
  assert.equal(cancelCalled, true);
});

test("P0-1 非 2xx 超大响应体最多读取 64KB 并 cancel 释放连接槽位", async () => {
  let bytesPulled = 0;
  let cancelCalled = false;
  const chunk = new Uint8Array(16 * 1024).fill(65); // 16KB

  const hugeErrorFetch = async () => {
    const stream = new ReadableStream({
      pull(controller) {
        bytesPulled += chunk.byteLength;
        controller.enqueue(chunk);
      },
      cancel() {
        cancelCalled = true;
      },
    });
    return new Response(stream, { status: 502 });
  };

  const mailer = createBrevoMailer({
    apiKey: "brevo_k",
    from: "Auth <no-reply@example.com>",
    fetchImpl: hugeErrorFetch,
  });

  await assert.rejects(
    () =>
      mailer.send({
        to: "alice@example.edu",
        template: "password_changed_notice",
        data: {},
      }),
    /邮件发送失败（HTTP 502）/,
  );

  assert.equal(cancelCalled, true);
  assert.ok(bytesPulled <= 80 * 1024, `expected bounded read <= 80KB, got ${bytesPulled}`);
});

test("P2 from 与 idempotencyKey 控制字符剥离，Mailjet UTF-8 安全 Base64，FailClosed reason 透出", async () => {
  let captured = null;
  const captureFetch = async (_url, init) => {
    captured = {
      headers: init?.headers,
      body: JSON.parse(String(init?.body ?? "{}")),
    };
    return new Response(JSON.stringify({ id: "ok_1", messageId: "ok_1" }), { status: 200 });
  };

  // 1. Resend & Webhook 控制字符清洗
  const resend = createResendMailer({
    apiKey: "re_k",
    from: "App\r\nBcc: evil@attacker.com <no-reply@example.com>\x00\x7f",
    fetchImpl: captureFetch,
  });
  await resend.send({
    to: "user@example.edu",
    template: "password_changed_notice",
    data: {},
    idempotencyKey: "key-\r\nX-Injected: 1\x1f",
  });
  assert.equal(/[\r\n\x00-\x1f\x7f]/.test(captured.body.from), false);
  assert.equal(/[\r\n\x00-\x1f\x7f]/.test(captured.headers["Idempotency-Key"]), false);
  assert.equal(captured.headers["Idempotency-Key"], "key-X-Injected: 1");

  const webhook = createWebhookMailer({
    apiUrl: "https://relay.example.org/mail",
    from: "App\nName <no-reply@example.com>",
    fetchImpl: captureFetch,
  });
  await webhook.send({
    to: "user@example.edu",
    template: "password_changed_notice",
    data: {},
    idempotencyKey: "wh\r\n-123",
  });
  assert.equal(/[\r\n\x00-\x1f\x7f]/.test(captured.body.from), false);
  assert.equal(captured.headers["Idempotency-Key"], "wh-123");

  // 2. Mailjet UTF-8 安全 Base64（非 ASCII 密钥不抛 InvalidCharacterError）
  const mailjet = createMailjetMailer({
    apiKey: "用户🔑key",
    apiSecret: "密钥✨secret",
    from: "App <no-reply@example.com>",
    fetchImpl: captureFetch,
  });
  await mailjet.send({
    to: "user@example.edu",
    template: "password_changed_notice",
    data: {},
  });
  const expectedB64 = Buffer.from("用户🔑key:密钥✨secret", "utf8").toString("base64");
  assert.equal(captured.headers.Authorization, `Basic ${expectedB64}`);

  // 3. SMTP2GO 正常发信
  const smtp2go = createSmtp2goMailer({
    apiKey: "s2g_key",
    from: "App\r\n <no-reply@example.com>",
    fetchImpl: captureFetch,
  });
  await smtp2go.send({
    to: "user@example.edu",
    template: "password_changed_notice",
    data: {},
  });
  assert.equal(/[\r\n\x00-\x1f\x7f]/.test(captured.body.sender), false);

  // 4. createFailClosedMailer(reason)
  const fc = createFailClosedMailer("非法 MAIL_PROVIDER 配置: sendgrid");
  await assert.rejects(
    () => fc.send({ to: "real@example.edu", template: "password_changed_notice", data: {} }),
    /发信服务未配置（非法 MAIL_PROVIDER 配置: sendgrid），无法投递邮件/,
  );
});
