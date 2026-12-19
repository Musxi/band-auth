// 发信服务层与 Better Auth 邮件钩子回归测试（FR-B57）
// 运行：node --test tests/regression/mailer.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  MAIL_PROVIDERS,
  MAIL_TEMPLATES,
  createBrevoMailer,
  createFailClosedMailer,
  createMailjetMailer,
  createOutboxSinkMailer,
  createResendMailer,
  createSmtp2goMailer,
  createWebhookMailer,
  isSyntheticEmail,
  renderMailTemplate,
  resolveMailProvider,
  withMailAudit,
} from "../../packages/mailer/src/index.ts";
import {
  buildAuthOptions,
  isMailerConfigured,
  resolveAppName,
  resolveMailer,
} from "../../packages/auth/src/index.ts";
import { computePublicEnvFingerprint } from "../../apps/idp/src/public-cache.ts";

const dummyDb = {
  batch: async () => [],
  exec: async () => ({ success: true }),
  prepare: () => ({
    bind: () => ({}),
    all: async () => ({ results: [] }),
    first: async () => null,
    run: async () => ({ success: true }),
  }),
};

test("TC-FR-B57-template: 渲染中文模板并对用户输入做 HTML 转义", () => {
  const rendered = renderMailTemplate("verify_email", {
    url: "https://auth.api.band/verify-email?token=abc",
    userName: '<script>alert("xss")</script>',
  });
  assert.match(rendered.subject, /验证/);
  assert.equal(rendered.html.includes("<script>"), false);
  assert.equal(rendered.html.includes("&lt;script&gt;"), true);

  assert.throws(
    () => renderMailTemplate("verify_email", { url: "javascript:alert(1)" }),
    /合法链接/,
  );
});

test("TC-FR-B57-resend: 真实邮箱发信成功，HTTP 500 失败 fail closed，合成邮箱零调用", async () => {
  let fetchCalls = 0;
  const okMailer = createResendMailer({
    apiKey: "re_test_key",
    from: "Band Auth <no-reply@auth.example.com>",
    fetchImpl: async () => {
      fetchCalls++;
      return new Response(JSON.stringify({ id: "msg_123" }), { status: 200 });
    },
  });

  const skipped = await okMailer.send({
    to: "u123@no-reply.idp.internal",
    template: "verify_email",
    data: { url: "https://auth.api.band/verify-email?token=t1" },
  });
  assert.deepEqual(skipped, { ok: false, skipped: "synthetic" });
  assert.equal(fetchCalls, 0);

  const sent = await okMailer.send({
    to: "alice@example.edu",
    template: "reset_password",
    data: { url: "https://auth.api.band/reset-password/t2" },
    idempotencyKey: "idem-1",
  });
  assert.deepEqual(sent, { ok: true, id: "msg_123" });
  assert.equal(fetchCalls, 1);

  const failingMailer = createResendMailer({
    apiKey: "re_test_key",
    from: "Band Auth <no-reply@auth.example.com>",
    fetchImpl: async () => new Response("server error", { status: 500 }),
  });
  await assert.rejects(
    () =>
      failingMailer.send({
        to: "alice@example.edu",
        template: "two_factor_otp",
        data: { code: "654321" },
      }),
    /邮件发送失败/,
  );
});

test("TC-FR-B57-fail-closed: 未配置发信密钥时真实邮箱 fail closed，合成邮箱跳过", async () => {
  const mailer = createFailClosedMailer();
  assert.deepEqual(
    await mailer.send({
      to: "user@no-reply.idp.internal",
      template: "verify_email",
      data: { url: "https://auth.api.band/verify-email?token=1" },
    }),
    { ok: false, skipped: "synthetic" },
  );
  await assert.rejects(
    () =>
      mailer.send({
        to: "real@example.com",
        template: "verify_email",
        data: { url: "https://auth.api.band/verify-email?token=1" },
      }),
    /发信服务未配置/,
  );
});

test("TC-FR-B57-hooks: buildAuthOptions 验证与重置钩子接线且合成邮箱零发信", async () => {
  const sink = createOutboxSinkMailer();
  const options = buildAuthOptions({
    DB: dummyDb,
    BETTER_AUTH_SECRET: "12345678901234567890123456789012",
    BETTER_AUTH_URL: "https://auth.api.band",
    PAIRWISE_SECRET: "abcdefghijklmnopqrstuvwxyz123456",
    MAILER: sink,
  });

  const sendVerify = options.emailVerification?.sendVerificationEmail;
  const sendReset = options.emailAndPassword?.sendResetPassword;
  assert.equal(typeof sendVerify, "function");
  assert.equal(typeof sendReset, "function");

  // 1. 合成邮箱验证豁免：不发信
  const syntheticAddr = "wx_open_1@no-reply.idp.internal";
  assert.equal(isSyntheticEmail(syntheticAddr), true);
  await sendVerify(
    {
      user: { id: "u1", email: syntheticAddr, name: "WeChat User", emailVerified: false, createdAt: new Date(), updatedAt: new Date() },
      url: "https://auth.api.band/verify-email?token=t1",
      token: "t1",
    },
    undefined,
  );
  assert.equal(sink.callCount(), 0);
  sink.assertNeverSentTo(syntheticAddr);

  // 2. 合成邮箱找回密码：直接拒绝且零发信
  await assert.rejects(
    () =>
      sendReset(
        {
          user: { id: "u1", email: syntheticAddr, name: "WeChat User", emailVerified: false, createdAt: new Date(), updatedAt: new Date() },
          url: "https://auth.api.band/reset-password/t1",
          token: "t1",
        },
        undefined,
      ),
    /不支持通过邮箱找回密码/,
  );
  assert.equal(sink.callCount(), 0);

  // 3. 真实邮箱验证与找回密码：进入 sink 并补全 callbackURL
  await sendVerify(
    {
      user: { id: "u2", email: "bob@example.edu", name: "Bob", emailVerified: false, createdAt: new Date(), updatedAt: new Date() },
      url: "https://auth.api.band/verify-email?token=t2",
      token: "t2",
    },
    undefined,
  );
  await sendReset(
    {
      user: { id: "u2", email: "bob@example.edu", name: "Bob", emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
      url: "https://auth.api.band/reset-password/t3",
      token: "t3",
    },
    undefined,
  );

  assert.equal(sink.callCount(), 2);
  const bobMails = sink.forAddress("bob@example.edu");
  assert.equal(bobMails.length, 2);
  assert.equal(bobMails[0].template, "verify_email");
  assert.match(String(bobMails[0].data.url), /callbackURL=https%3A%2F%2Fauth\.api\.band%2Fverify-email%3Fverified%3D1/);
  assert.equal(bobMails[1].template, "reset_password");
});

test("TC-P3-21: 11 类中英双语模板全覆盖、HTML/纯文本、XSS 转义与发信失败 fail closed 审计", async () => {
  assert.equal(MAIL_TEMPLATES.length, 11);

  const sampleData = {
    url: "https://auth.api.band/action?token=tok_123",
    cancelUrl: "https://auth.api.band/account#deletion",
    code: "847291",
    userName: '<img src=x onerror="alert(1)">',
    tenantName: '<b>Acme & Co</b>',
    newEmail: "new@example.com",
    oldEmail: "old@example.com",
    scheduledDeleteAt: "2026-12-07T00:00:00.000Z",
    expiresMinutes: 15,
  };

  for (const template of MAIL_TEMPLATES) {
    for (const locale of ["zh-CN", "en-US"]) {
      const rendered = renderMailTemplate(template, sampleData, locale);
      assert.equal(rendered.locale, locale);
      assert.ok(rendered.subject.length > 0, `${template}/${locale} subject empty`);
      assert.ok(rendered.text.length > 0, `${template}/${locale} text empty`);
      assert.ok(rendered.html.includes(`lang="${locale}"`), `${template}/${locale} html lang mismatch`);
      assert.equal(rendered.html.includes("<img src=x"), false, `${template}/${locale} XSS unescaped`);
      assert.equal(rendered.html.includes("&lt;img"), true, `${template}/${locale} escaped userName missing`);
    }
  }

  // 非法 URL 注入拦截
  assert.throws(
    () => renderMailTemplate("email_change_verify", { url: "javascript:alert(1)" }),
    /合法链接/,
  );

  // withMailAudit: 发信失败先记审计再严格 fail closed
  const auditEvents = [];
  const audited = withMailAudit(createFailClosedMailer(), {
    onSendFailure: (info) => {
      auditEvents.push(info);
    },
  });

  await assert.rejects(
    () =>
      audited.send({
        to: "user@example.com",
        template: "password_changed_notice",
        data: { userName: "Alice" },
      }),
    /发信服务未配置/,
  );
  assert.equal(auditEvents.length, 1);
  assert.equal(auditEvents[0].template, "password_changed_notice");
});

test("TC-BRANDING-app-name: 自定义 APP_NAME 穿透 resolveMailer/buildAuthOptions，空白回退且剥离控制字符", async () => {
  // 1. 注入 env.MAILER 时 env.APP_NAME 生效于直接发信与 Better Auth 钩子
  const sink = createOutboxSinkMailer();
  const customEnv = {
    DB: dummyDb,
    BETTER_AUTH_SECRET: "12345678901234567890123456789012",
    BETTER_AUTH_URL: "https://auth.api.band",
    PAIRWISE_SECRET: "abcdefghijklmnopqrstuvwxyz123456",
    APP_NAME: "Acme Auth",
    MAILER: sink,
  };
  const opts = buildAuthOptions(customEnv);
  assert.equal(opts.appName, "Acme Auth");

  await opts.emailVerification?.sendVerificationEmail?.(
    {
      user: {
        id: "u10",
        email: "carol@example.edu",
        name: "Carol",
        emailVerified: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      url: "https://auth.api.band/verify-email?token=tok10",
      token: "tok10",
    },
    undefined,
  );
  const directMailer = resolveMailer(customEnv);
  await directMailer.send({
    to: "carol@example.edu",
    template: "password_changed_notice",
    data: { userName: "Carol", appName: "   " },
  });
  await directMailer.send({
    to: "carol@example.edu",
    template: "password_changed_notice",
    data: { userName: "Carol", appName: "\x07\x00" },
  });
  await directMailer.send({
    to: "carol@example.edu",
    template: "password_changed_notice",
    data: { userName: "Carol", appName: "Portal\r\nBcc: evil@attacker.test" },
  });

  const sent = sink.forAddress("carol@example.edu");
  assert.equal(sent.length, 4);
  assert.match(sent[0].subject, /Acme Auth/);
  assert.match(sent[0].html, /Acme Auth/);
  assert.match(sent[1].subject, /Acme Auth/);
  assert.match(sent[2].subject, /Acme Auth/);
  assert.equal(sent[3].data.appName, "Portal Bcc: evil@attacker.test");
  assert.equal(/[\r\n\x00-\x1f]/.test(String(sent[3].data.appName ?? "")), false);

  // 2. 空白或纯控制字符 data.appName 正确回退到 mailer 级 appName，且 entry.data 不残留脏控制字符
  const scopedSink = createOutboxSinkMailer({ appName: "Portal ID" });
  await scopedSink.send({
    to: "dave@example.edu",
    template: "verify_email",
    data: { url: "https://auth.api.band/verify-email?token=tok11", appName: "\x00\x1f" },
  });
  assert.match(scopedSink.list()[0].subject, /Portal ID/);
  assert.equal(scopedSink.list()[0].data.appName, "Portal ID");

  // 3. 含控制字符/CRLF 与 RFC 5322 特殊字符的 APP_NAME 被安全净化，防止邮件头注入
  assert.equal(resolveAppName({ APP_NAME: "Acme\r\nAuth" }), "Acme Auth");
  assert.equal(resolveAppName({ APP_NAME: "   \t\r\n  " }), "Band Auth");
  const rendered = renderMailTemplate("verify_email", {
    url: "https://auth.api.band/verify-email?token=tok12",
    appName: "Acme\r\n<Auth>",
  });
  assert.equal(/[\r\n]/.test(rendered.subject), false);
  assert.equal(rendered.html.includes("<Auth>"), false);
  assert.equal(rendered.html.includes("&lt;Auth&gt;"), true);

  let capturedDefaultFrom = "";
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    capturedDefaultFrom = String(body.from ?? "");
    return new Response(JSON.stringify({ id: "msg_from" }), { status: 200 });
  };
  try {
    const resendMailer = resolveMailer({
      DB: dummyDb,
      BETTER_AUTH_SECRET: "12345678901234567890123456789012",
      BETTER_AUTH_URL: "https://auth.api.band",
      PAIRWISE_SECRET: "abcdefghijklmnopqrstuvwxyz123456",
      APP_NAME: 'Acme "Cloud"\r\nCorp',
      RESEND_API_KEY: "re_test_key",
    });
    await resendMailer.send({
      to: "frank@example.edu",
      template: "verify_email",
      data: { url: "https://auth.api.band/verify-email?token=tok14" },
    });
  } finally {
    globalThis.fetch = origFetch;
  }
  assert.equal(capturedDefaultFrom, '"Acme \\"Cloud\\" Corp" <no-reply@auth.api.band>');
  assert.equal(/[\r\n]/.test(capturedDefaultFrom), false);

  let capturedDotFrom = "";
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    capturedDotFrom = String(body.from ?? "");
    return new Response(JSON.stringify({ id: "msg_dot" }), { status: 200 });
  };
  try {
    const dotResendMailer = resolveMailer({
      DB: dummyDb,
      BETTER_AUTH_SECRET: "12345678901234567890123456789012",
      BETTER_AUTH_URL: "https://auth.api.band",
      PAIRWISE_SECRET: "abcdefghijklmnopqrstuvwxyz123456",
      APP_NAME: "Acme Inc.",
      RESEND_API_KEY: "re_test_key",
    });
    await dotResendMailer.send({
      to: "grace@example.edu",
      template: "verify_email",
      data: { url: "https://auth.api.band/verify-email?token=tok15" },
    });
  } finally {
    globalThis.fetch = origFetch;
  }
  assert.equal(capturedDotFrom, '"Acme Inc." <no-reply@auth.api.band>');

  let capturedPayload = null;
  const directResend = createResendMailer({
    apiKey: "re_test_key",
    from: '"Acme \\"Cloud\\" Corp" <no-reply@auth.api.band>',
    appName: "Acme\r\nCloud",
    fetchImpl: async (_url, init) => {
      capturedPayload = JSON.parse(String(init?.body ?? "{}"));
      return new Response(JSON.stringify({ id: "msg_custom" }), { status: 200 });
    },
  });
  await directResend.send({
    to: "erin@example.edu",
    template: "verify_email",
    data: { url: "https://auth.api.band/verify-email?token=tok13", appName: "\x07" },
  });
  assert.equal(capturedPayload?.subject, "验证你的 Acme Cloud 邮箱");
  assert.equal(/[\r\n]/.test(String(capturedPayload?.subject ?? "")), false);
});

test("TC-FR-B57-mail-api-url: 生产允许 https 自定义网关、非法 http fail-closed、dev 允许 http mock", async () => {
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), auth: init?.headers && typeof init.headers === "object" ? init.headers.Authorization : undefined });
    return new Response(JSON.stringify({ id: "msg_gw_1" }), { status: 200 });
  };

  try {
    // 1. 生产显式 ENVIRONMENT="prod" + https 网关
    const prodMailer = resolveMailer({
      DB: dummyDb,
      BETTER_AUTH_SECRET: "12345678901234567890123456789012",
      BETTER_AUTH_URL: "https://auth.api.band",
      PAIRWISE_SECRET: "abcdefghijklmnopqrstuvwxyz123456",
      ENVIRONMENT: "prod",
      RESEND_API_KEY: "gw_test_secret_token",
      MAIL_API_URL: "https://mailer.example.org/emails",
    });
    const res1 = await prodMailer.send({
      to: "alice@example.edu",
      template: "verify_email",
      data: { url: "https://auth.api.band/verify-email?token=tok_prod" },
    });
    assert.equal(res1.ok, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://mailer.example.org/emails");
    assert.equal(calls[0].auth, "Bearer gw_test_secret_token");

    // 2. 省略 ENVIRONMENT（默认 prod）+ https 网关同样生效
    const implicitProdMailer = resolveMailer({
      DB: dummyDb,
      BETTER_AUTH_SECRET: "12345678901234567890123456789012",
      BETTER_AUTH_URL: "https://auth.api.band",
      PAIRWISE_SECRET: "abcdefghijklmnopqrstuvwxyz123456",
      RESEND_API_KEY: "gw_test_secret_token",
      MAIL_API_URL: "https://mailer.example.org/emails",
    });
    const res2 = await implicitProdMailer.send({
      to: "bob@example.edu",
      template: "verify_email",
      data: { url: "https://auth.api.band/verify-email?token=tok_impl" },
    });
    assert.equal(res2.ok, true);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].url, "https://mailer.example.org/emails");

    // 3. 生产误配明文 http:// 时必须 fail-closed，绝不回退到官方 api.resend.com 泄露自建密钥
    const badProdMailer = resolveMailer({
      DB: dummyDb,
      BETTER_AUTH_SECRET: "12345678901234567890123456789012",
      BETTER_AUTH_URL: "https://auth.api.band",
      PAIRWISE_SECRET: "abcdefghijklmnopqrstuvwxyz123456",
      ENVIRONMENT: "prod",
      RESEND_API_KEY: "gw_test_secret_token",
      MAIL_API_URL: "http://mailer.example.org/emails",
    });
    await assert.rejects(
      () =>
        badProdMailer.send({
          to: "carol@example.edu",
          template: "verify_email",
          data: { url: "https://auth.api.band/verify-email?token=tok_bad" },
        }),
      /发信服务未配置/,
    );
    assert.equal(calls.length, 2);

    // 4. dev 环境允许本地 http mock
    const devMailer = resolveMailer({
      DB: dummyDb,
      BETTER_AUTH_SECRET: "12345678901234567890123456789012",
      BETTER_AUTH_URL: "http://127.0.0.1:8787",
      PAIRWISE_SECRET: "abcdefghijklmnopqrstuvwxyz123456",
      ENVIRONMENT: "dev",
      RESEND_API_KEY: "gw_test_secret_token",
      MAIL_API_URL: "http://127.0.0.1:4100/mock-mail/emails",
    });
    const res4 = await devMailer.send({
      to: "dave@example.edu",
      template: "verify_email",
      data: { url: "http://127.0.0.1:8787/verify-email?token=tok_dev" },
    });
    assert.equal(res4.ok, true);
    assert.equal(calls.length, 3);
    assert.equal(calls[2].url, "http://127.0.0.1:4100/mock-mail/emails");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("TC-MAILER-provider-whitelist: resolveMailProvider 大小写/空白宽容与非法值 Fail-Closed", async () => {
  assert.deepEqual([...MAIL_PROVIDERS], ["resend", "brevo", "mailjet", "smtp2go", "webhook"]);
  assert.equal(resolveMailProvider(undefined), "resend");
  assert.equal(resolveMailProvider(""), "resend");
  assert.equal(resolveMailProvider("   \t "), "resend");
  assert.equal(resolveMailProvider("RESEND"), "resend");
  assert.equal(resolveMailProvider("  Brevo  "), "brevo");
  assert.equal(resolveMailProvider("MailJet"), "mailjet");
  assert.equal(resolveMailProvider("SMTP2GO"), "smtp2go");
  assert.equal(resolveMailProvider("  webhook "), "webhook");
  for (const bad of ["sendgrid", "ses", "postmark", "smtp", "resend x"]) {
    assert.throws(() => resolveMailProvider(bad), /非法 MAIL_PROVIDER/);
  }
  // P0-2：错误 MAIL_PROVIDER 不阻塞 createAuth 热路径初始化，但实际发信时必须 Fail-Closed 拒绝
  const failClosed = resolveMailer({
    DB: dummyDb, BETTER_AUTH_SECRET: "12345678901234567890123456789012",
    BETTER_AUTH_URL: "https://auth.api.band", PAIRWISE_SECRET: "abcdefghijklmnopqrstuvwxyz123456",
    MAIL_PROVIDER: "sendgrid", MAIL_API_KEY: "sg_key",
  });
  await assert.rejects(
    () =>
      failClosed.send({
        to: "alice@example.edu",
        template: "verify_email",
        data: { url: "https://auth.api.band/verify?token=t1" },
      }),
    /非法 MAIL_PROVIDER/,
  );
});

test("TC-MAILER-multi-providers: 5 种 Provider 请求载荷/Header、合成邮箱零调用与 HTTP 500 Fail-Closed", async () => {
  const capture = (status, respBody) => {
    let req = null;
    const fetchImpl = async (url, init) => {
      req = { url: String(url), method: init?.method, headers: init?.headers, body: JSON.parse(String(init?.body ?? "{}")) };
      return new Response(typeof respBody === "string" ? respBody : JSON.stringify(respBody), { status });
    };
    return { fetchImpl, get: () => req };
  };

  // 1. Brevo
  const brevoCap = capture(201, { messageId: "<brevo_1@smtp>" });
  const brevoMailer = createBrevoMailer({
    apiKey: "xkeysib-secret-token", from: "Acme Auth <no-reply@acme.example.com>", brandName: "Acme Auth", fetchImpl: brevoCap.fetchImpl,
  });
  assert.deepEqual(
    await brevoMailer.send({ to: "alice@example.edu", template: "verify_email", locale: "en-US", data: { url: "https://auth.example.com/verify?token=b1", userName: "Alice" } }),
    { ok: true, id: "<brevo_1@smtp>" },
  );
  assert.equal(brevoCap.get().url, "https://api.brevo.com/v3/smtp/email");
  assert.equal(brevoCap.get().headers["api-key"], "xkeysib-secret-token");
  assert.deepEqual(brevoCap.get().body.sender, { name: "Acme Auth", email: "no-reply@acme.example.com" });
  assert.deepEqual(brevoCap.get().body.to, [{ email: "alice@example.edu" }]);
  assert.match(brevoCap.get().body.subject, /Verify your Acme Auth email/);
  assert.match(brevoCap.get().body.textContent, /token=b1/);
  assert.match(brevoCap.get().body.htmlContent, /Acme Auth/);

  // 2. Mailjet
  const mjCap = capture(200, { Messages: [{ Status: "success", To: [{ MessageUUID: "mj-uuid-42" }] }] });
  const mjMailer = createMailjetMailer({
    apiKey: "mj_pub_key", apiSecret: "mj_priv_secret", from: '"Acme Inc." <no-reply@acme.example.com>', fetchImpl: mjCap.fetchImpl,
  });
  assert.deepEqual(
    await mjMailer.send({ to: "bob@example.edu", template: "two_factor_otp", data: { code: "246810", brandName: "Acme Inc." } }),
    { ok: true, id: "mj-uuid-42" },
  );
  assert.equal(mjCap.get().url, "https://api.mailjet.com/v3.1/send");
  assert.equal(mjCap.get().headers.Authorization, `Basic ${btoa("mj_pub_key:mj_priv_secret")}`);
  assert.deepEqual(mjCap.get().body.Messages[0].From, { Email: "no-reply@acme.example.com", Name: "Acme Inc." });
  assert.deepEqual(mjCap.get().body.Messages[0].To, [{ Email: "bob@example.edu" }]);
  assert.match(mjCap.get().body.Messages[0].TextPart, /246810/);
  assert.match(mjCap.get().body.Messages[0].HTMLPart, /246810/);

  // 3. SMTP2GO
  const s2gCap = capture(200, { request_id: "req_1", data: { succeeded: 1, email_id: "em_99" } });
  const s2gMailer = createSmtp2goMailer({
    apiKey: "api-smtp2go-secret", from: "Band Auth <no-reply@auth.example.com>", fetchImpl: s2gCap.fetchImpl,
  });
  assert.deepEqual(
    await s2gMailer.send({ to: "carol@example.edu", template: "reset_password", data: { url: "https://auth.example.com/reset?token=s1" } }),
    { ok: true, id: "em_99" },
  );
  assert.equal(s2gCap.get().url, "https://api.smtp2go.com/v3/email/send");
  assert.equal(s2gCap.get().body.api_key, "api-smtp2go-secret");
  assert.equal(s2gCap.get().body.sender, "Band Auth <no-reply@auth.example.com>");
  assert.deepEqual(s2gCap.get().body.to, ["carol@example.edu"]);
  assert.match(s2gCap.get().body.text_body, /token=s1/);
  assert.match(s2gCap.get().body.html_body, /token=s1/);

  // 4. Webhook（带/不带 Bearer 与 Idempotency-Key）
  const whCap = capture(200, { id: "wh_msg_7" });
  const whMailer = createWebhookMailer({
    apiUrl: "https://relay.example.org/v1/mail", apiKey: "wh_bearer_secret",
    from: "Portal Mail <no-reply@portal.example.org>", brandName: "Portal Mail", fetchImpl: whCap.fetchImpl,
  });
  assert.deepEqual(
    await whMailer.send({ to: "dave@example.edu", template: "verify_email", locale: "zh-CN", idempotencyKey: "idem-wh-1", data: { url: "https://portal.example.org/verify?token=w1" } }),
    { ok: true, id: "wh_msg_7" },
  );
  assert.equal(whCap.get().url, "https://relay.example.org/v1/mail");
  assert.equal(whCap.get().headers.Authorization, "Bearer wh_bearer_secret");
  assert.equal(whCap.get().headers["Idempotency-Key"], "idem-wh-1");
  assert.equal(whCap.get().body.from, "Portal Mail <no-reply@portal.example.org>");
  assert.equal(whCap.get().body.fromName, "Portal Mail");
  assert.equal(whCap.get().body.fromEmail, "no-reply@portal.example.org");
  assert.equal(whCap.get().body.to, "dave@example.edu");
  assert.equal(whCap.get().body.template, "verify_email");
  assert.equal(whCap.get().body.locale, "zh-CN");
  assert.match(whCap.get().body.subject, /Portal Mail/);
  assert.match(whCap.get().body.text, /w1/);
  assert.match(whCap.get().body.html, /w1/);

  let anonHeaders = null;
  const anonWh = createWebhookMailer({
    apiUrl: "https://relay.example.org/v1/mail", from: "Portal Mail <no-reply@portal.example.org>",
    fetchImpl: async (_u, init) => { anonHeaders = init?.headers; return new Response(null, { status: 204 }); },
  });
  assert.deepEqual(await anonWh.send({ to: "erin@example.edu", template: "password_changed_notice", data: {} }), { ok: true, id: "webhook-accepted" });
  assert.equal("Authorization" in anonHeaders, false);

  // 5. 5 种适配器统一防呆：合成邮箱零调用、空收件人拦截、HTTP 500 & 网络异常 Fail-Closed 不泄密
  const factories = [
    (fetchImpl) => createResendMailer({ apiKey: "secret_resend_leak", from: "App <no-reply@example.com>", fetchImpl }),
    (fetchImpl) => createBrevoMailer({ apiKey: "secret_brevo_leak", from: "App <no-reply@example.com>", fetchImpl }),
    (fetchImpl) => createMailjetMailer({ apiKey: "secret_mj_k", apiSecret: "secret_mj_s", from: "App <no-reply@example.com>", fetchImpl }),
    (fetchImpl) => createSmtp2goMailer({ apiKey: "secret_s2g_leak", from: "App <no-reply@example.com>", fetchImpl }),
    (fetchImpl) => createWebhookMailer({ apiUrl: "https://relay.example.org/mail", apiKey: "secret_wh_leak", from: "App <no-reply@example.com>", fetchImpl }),
  ];
  for (const build of factories) {
    let calls = 0;
    const okM = build(async () => { calls++; return new Response("{}", { status: 200 }); });
    assert.deepEqual(await okM.send({ to: "u99@no-reply.idp.internal", template: "password_changed_notice", data: {} }), { ok: false, skipped: "synthetic" });
    await assert.rejects(() => okM.send({ to: "   ", template: "password_changed_notice", data: {} }), /收件人邮箱不能为空/);
    assert.equal(calls, 0);

    const err500 = build(async () => new Response("upstream secret_leak", { status: 500 }));
    await assert.rejects(() => err500.send({ to: "real@example.edu", template: "password_changed_notice", data: {} }), (e) => {
      assert.match(String(e.message), /邮件发送失败（HTTP 500）/);
      assert.equal(String(e.message).includes("secret_"), false);
      return true;
    });

    const netErr = build(async () => { throw new Error("socket reset secret_leak"); });
    await assert.rejects(() => netErr.send({ to: "real@example.edu", template: "password_changed_notice", data: {} }), (e) => {
      assert.match(String(e.message), /邮件服务请求失败/);
      assert.equal(String(e.message).includes("secret_"), false);
      return true;
    });
  }
});

test("TC-MAILER-resolve-env: resolveMailer 多通道环境变量分流、向后兼容与 Webhook SSRF 守卫", async () => {
  const baseEnv = {
    DB: dummyDb, BETTER_AUTH_SECRET: "12345678901234567890123456789012",
    BETTER_AUTH_URL: "https://auth.api.band", PAIRWISE_SECRET: "abcdefghijklmnopqrstuvwxyz123456", ENVIRONMENT: "prod",
  };
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init?.headers, body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(JSON.stringify({ id: "ok_1", messageId: "ok_1" }), { status: 200 });
  };
  const notice = (to) => ({ to, template: "password_changed_notice", data: {} });

  try {
    // 1. Resend 回退读取 MAIL_API_KEY
    await resolveMailer({ ...baseEnv, MAIL_API_KEY: "re_via_generic" }).send(notice("a@example.edu"));
    assert.equal(calls.at(-1).url, "https://api.resend.com/emails");
    assert.equal(calls.at(-1).headers.Authorization, "Bearer re_via_generic");

    // 2. Brevo 分流 + 缺密钥 Fail-Closed
    await resolveMailer({ ...baseEnv, MAIL_PROVIDER: "BREVO", MAIL_API_KEY: "brevo_k1" }).send(notice("b@example.edu"));
    assert.equal(calls.at(-1).url, "https://api.brevo.com/v3/smtp/email");
    assert.equal(calls.at(-1).headers["api-key"], "brevo_k1");
    await assert.rejects(() => resolveMailer({ ...baseEnv, MAIL_PROVIDER: "brevo", RESEND_API_KEY: "re_ignored" }).send(notice("b@example.edu")), /发信服务未配置/);

    // 3. SMTP2GO 分流 + 缺密钥 Fail-Closed
    await resolveMailer({ ...baseEnv, MAIL_PROVIDER: "smtp2go", MAIL_API_KEY: "s2g_k1" }).send(notice("c@example.edu"));
    assert.equal(calls.at(-1).url, "https://api.smtp2go.com/v3/email/send");
    assert.equal(calls.at(-1).body.api_key, "s2g_k1");
    await assert.rejects(() => resolveMailer({ ...baseEnv, MAIL_PROVIDER: "smtp2go" }).send(notice("c@example.edu")), /发信服务未配置/);

    // 4. Mailjet 分流（需同时有 MAIL_API_KEY 与 MAIL_API_SECRET）
    await resolveMailer({ ...baseEnv, MAIL_PROVIDER: "mailjet", MAIL_API_KEY: "mj_k1", MAIL_API_SECRET: "mj_s1" }).send(notice("d@example.edu"));
    assert.equal(calls.at(-1).url, "https://api.mailjet.com/v3.1/send");
    assert.equal(calls.at(-1).headers.Authorization, `Basic ${btoa("mj_k1:mj_s1")}`);
    for (const partial of [{ MAIL_API_KEY: "mj_only_key" }, { MAIL_API_SECRET: "mj_only_secret" }]) {
      await assert.rejects(() => resolveMailer({ ...baseEnv, MAIL_PROVIDER: "mailjet", ...partial }).send(notice("d@example.edu")), /发信服务未配置/);
    }

    // 5. Webhook：prod 放行公网 HTTPS，拦截缺失/HTTP/内网与回环；dev 仅放行 localhost
    await resolveMailer({ ...baseEnv, MAIL_PROVIDER: "webhook", MAIL_API_URL: "https://relay.example.org/mail", MAIL_API_KEY: "wh_tok" }).send(notice("e@example.edu"));
    assert.equal(calls.at(-1).url, "https://relay.example.org/mail");
    assert.equal(calls.at(-1).headers.Authorization, "Bearer wh_tok");

    for (const badUrl of [
      undefined, "http://relay.example.org/mail", "https://127.0.0.1/mail", "https://10.0.0.1/mail",
      "https://169.254.169.254/latest/meta-data", "https://[::1]/mail", "https://localhost/mail", "https://user:pass@relay.example.org/mail",
    ]) {
      await assert.rejects(() => resolveMailer({ ...baseEnv, MAIL_PROVIDER: "webhook", MAIL_API_URL: badUrl }).send(notice("e@example.edu")), /发信服务未配置/);
    }

    await resolveMailer({ ...baseEnv, ENVIRONMENT: "dev", MAIL_PROVIDER: "webhook", MAIL_API_URL: "http://127.0.0.1:4100/webhook-mail" }).send(notice("f@example.edu"));
    assert.equal(calls.at(-1).url, "http://127.0.0.1:4100/webhook-mail");
    await assert.rejects(
      () => resolveMailer({ ...baseEnv, ENVIRONMENT: "dev", MAIL_PROVIDER: "webhook", MAIL_API_URL: "http://169.254.169.254/latest/meta-data" }).send(notice("f@example.edu")),
      /发信服务未配置/,
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("TC-MAILER-ssot-configured: isMailerConfigured 5 通道探测与边缘缓存指纹一致性", () => {
  const baseEnv = {
    DB: dummyDb,
    BETTER_AUTH_SECRET: "12345678901234567890123456789012",
    BETTER_AUTH_URL: "https://auth.api.band",
    PAIRWISE_SECRET: "abcdefghijklmnopqrstuvwxyz123456",
    ENVIRONMENT: "prod",
  };

  // 0. 显式注入 MAILER 实例（测试/运行期覆盖）始终为 true（即使 MAIL_PROVIDER 非法也不受影响）
  const sink = createOutboxSinkMailer();
  assert.equal(isMailerConfigured({ ...baseEnv, MAILER: sink }), true);
  assert.equal(isMailerConfigured({ ...baseEnv, MAILER: sink, MAIL_PROVIDER: "invalid_provider" }), true);

  // 1. resend（默认通道 + 显式 resend）：支持 RESEND_API_KEY 与 MAIL_API_KEY 回退，校验 MAIL_API_URL
  assert.equal(isMailerConfigured({ ...baseEnv }), false);
  assert.equal(isMailerConfigured({ ...baseEnv, RESEND_API_KEY: "   " }), false);
  assert.equal(isMailerConfigured({ ...baseEnv, RESEND_API_KEY: "re_live_1" }), true);
  assert.equal(isMailerConfigured({ ...baseEnv, MAIL_API_KEY: "re_fallback_1" }), true);
  assert.equal(
    isMailerConfigured({ ...baseEnv, MAIL_PROVIDER: "resend", RESEND_API_KEY: "re_live_1", MAIL_API_URL: "http://api.resend.com" }),
    false,
  );
  assert.equal(
    isMailerConfigured({ ...baseEnv, ENVIRONMENT: "dev", MAIL_PROVIDER: "resend", RESEND_API_KEY: "re_dev_1", MAIL_API_URL: "http://127.0.0.1:4100/resend" }),
    true,
  );

  // 2. brevo：仅认 MAIL_API_KEY，忽略 RESEND_API_KEY，校验可选 MAIL_API_URL
  assert.equal(isMailerConfigured({ ...baseEnv, MAIL_PROVIDER: "brevo" }), false);
  assert.equal(isMailerConfigured({ ...baseEnv, MAIL_PROVIDER: "brevo", RESEND_API_KEY: "re_ignored" }), false);
  assert.equal(isMailerConfigured({ ...baseEnv, MAIL_PROVIDER: "BREVO", MAIL_API_KEY: "xkeysib-1" }), true);
  assert.equal(
    isMailerConfigured({ ...baseEnv, MAIL_PROVIDER: "brevo", MAIL_API_KEY: "xkeysib-1", MAIL_API_URL: "http://api.brevo.com/v3/smtp/email" }),
    false,
  );

  // 3. smtp2go：仅认 MAIL_API_KEY
  assert.equal(isMailerConfigured({ ...baseEnv, MAIL_PROVIDER: "smtp2go" }), false);
  assert.equal(isMailerConfigured({ ...baseEnv, MAIL_PROVIDER: "smtp2go", RESEND_API_KEY: "re_ignored" }), false);
  assert.equal(isMailerConfigured({ ...baseEnv, MAIL_PROVIDER: "smtp2go", MAIL_API_KEY: "api-s2g-1" }), true);

  // 4. mailjet：单密钥 false，双密钥（MAIL_API_KEY + MAIL_API_SECRET）true
  assert.equal(isMailerConfigured({ ...baseEnv, MAIL_PROVIDER: "mailjet" }), false);
  assert.equal(isMailerConfigured({ ...baseEnv, MAIL_PROVIDER: "mailjet", MAIL_API_KEY: "mj_pub_only" }), false);
  assert.equal(isMailerConfigured({ ...baseEnv, MAIL_PROVIDER: "mailjet", MAIL_API_SECRET: "mj_priv_only" }), false);
  assert.equal(
    isMailerConfigured({ ...baseEnv, MAIL_PROVIDER: "mailjet", MAIL_API_KEY: "mj_pub", MAIL_API_SECRET: "mj_priv" }),
    true,
  );

  // 5. webhook：prod 公网 HTTPS true，HTTP/内网/回环/账密 URL false；dev localhost true（元数据内网仍 false）
  assert.equal(
    isMailerConfigured({ ...baseEnv, MAIL_PROVIDER: "webhook", MAIL_API_URL: "https://relay.example.org/v1/mail" }),
    true,
  );
  for (const badUrl of [
    undefined,
    "   ",
    "http://relay.example.org/v1/mail",
    "https://127.0.0.1/mail",
    "https://10.0.0.1/mail",
    "https://192.168.1.10/mail",
    "https://169.254.169.254/latest/meta-data",
    "https://[::1]/mail",
    "https://localhost/mail",
    "https://user:pass@relay.example.org/mail",
  ]) {
    assert.equal(
      isMailerConfigured({ ...baseEnv, MAIL_PROVIDER: "webhook", MAIL_API_URL: badUrl }),
      false,
      `expected false for prod webhook url: ${String(badUrl)}`,
    );
  }
  assert.equal(
    isMailerConfigured({ ...baseEnv, ENVIRONMENT: "dev", MAIL_PROVIDER: "webhook", MAIL_API_URL: "http://localhost:4100/webhook-mail" }),
    true,
  );
  assert.equal(
    isMailerConfigured({ ...baseEnv, ENVIRONMENT: "dev", MAIL_PROVIDER: "webhook", MAIL_API_URL: "http://127.0.0.1:4100/webhook-mail" }),
    true,
  );
  assert.equal(
    isMailerConfigured({ ...baseEnv, ENVIRONMENT: "dev", MAIL_PROVIDER: "webhook", MAIL_API_URL: "http://169.254.169.254/latest/meta-data" }),
    false,
  );

  // 6. 非法 MAIL_PROVIDER：静默返回 false，绝不抛错搞崩公开缓存或健康探测
  for (const invalidProvider of ["sendgrid", "ses", "postmark", "unknown"]) {
    assert.equal(
      isMailerConfigured({ ...baseEnv, MAIL_PROVIDER: invalidProvider, MAIL_API_KEY: "any_key", RESEND_API_KEY: "any_re" }),
      false,
    );
  }

  // 7. 边缘缓存指纹 computePublicEnvFingerprint 与治理桥接同源识别 m1 / m0
  const caps = { emailOtp: true, magicLink: true };
  const fpBrevoReady = computePublicEnvFingerprint(
    { ...baseEnv, MAIL_PROVIDER: "brevo", MAIL_API_KEY: "xkeysib-ready" },
    caps,
  );
  assert.equal(fpBrevoReady, "v2:t:0m1s0g0|emailOtp:1,magicLink:1");

  const fpBrevoMissingKey = computePublicEnvFingerprint(
    { ...baseEnv, MAIL_PROVIDER: "brevo", RESEND_API_KEY: "re_wrong_channel", MAIL_API_URL: "https://api.brevo.com/v3/smtp/email" },
    caps,
  );
  assert.equal(fpBrevoMissingKey, "v2:t:0m0s0g0|emailOtp:1,magicLink:1");

  const fpMailjetHalf = computePublicEnvFingerprint(
    { ...baseEnv, MAIL_PROVIDER: "mailjet", MAIL_API_KEY: "mj_only_one" },
    caps,
  );
  assert.equal(fpMailjetHalf, "v2:t:0m0s0g0|emailOtp:1,magicLink:1");

  const fpMailjetFull = computePublicEnvFingerprint(
    { ...baseEnv, MAIL_PROVIDER: "mailjet", MAIL_API_KEY: "mj_k", MAIL_API_SECRET: "mj_s" },
    caps,
  );
  assert.equal(fpMailjetFull, "v2:t:0m1s0g0|emailOtp:1,magicLink:1");

  const fpInvalidProvider = computePublicEnvFingerprint(
    { ...baseEnv, MAIL_PROVIDER: "invalid_provider", MAIL_API_KEY: "k", MAIL_API_URL: "https://relay.example.org/mail" },
    caps,
  );
  assert.equal(fpInvalidProvider, "v2:t:0m0s0g0|emailOtp:1,magicLink:1");
});
