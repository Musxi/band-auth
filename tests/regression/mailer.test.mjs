// 发信服务层与 Better Auth 邮件钩子回归测试（FR-B57）
// 运行：node --test tests/regression/mailer.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  MAIL_TEMPLATES,
  createFailClosedMailer,
  createOutboxSinkMailer,
  createResendMailer,
  isSyntheticEmail,
  renderMailTemplate,
  withMailAudit,
} from "../../packages/mailer/src/index.ts";
import { buildAuthOptions, resolveAppName, resolveMailer } from "../../packages/auth/src/index.ts";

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

test("TC-P3-21: 10 类中英双语模板全覆盖、HTML/纯文本、XSS 转义与发信失败 fail closed 审计", async () => {
  assert.equal(MAIL_TEMPLATES.length, 10);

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
