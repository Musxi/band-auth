// Wave 0 测试基础设施自测：D1 夹具 / 邮件 outbox / SMS mock / Turnstile dummy。
// 运行：node --test tests/infra.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  createD1Fixture,
  createMailSink,
  isSyntheticEmail,
  SYNTHETIC_EMAIL_DOMAIN,
  createSmsProvider,
  createTurnstileVerifier,
  TURNSTILE_DUMMY_SITE_KEY,
} from "./support/index.mjs";

const userRow = (id, email) => ({
  id,
  name: id,
  email,
  emailVerified: 1,
  image: null,
  createdAt: "2026-11-30T00:00:00.000Z",
  updatedAt: "2026-11-30T00:00:00.000Z",
});

// ---------------------------------------------------------------------------
// D1 内存夹具
// ---------------------------------------------------------------------------

test("TC-INFRA-D1: 迁移 DDL 建表并保留 cid_* 外键", () => {
  const db = createD1Fixture().loadMigration();
  const schema = db.schema();
  for (const table of ["user", "session", "oauthClient", "cidTenant", "cidTenantSite", "cidEventOutbox"]) {
    assert.ok(Array.isArray(schema[table]), `missing table ${table}`);
  }
  assert.ok(schema.user.includes("emailVerified"));
  const foreignKeys = (db.migrationDdl().match(/references\s+"/gi) ?? []).length;
  assert.ok(foreignKeys >= 20, `expected >=20 total references, got ${foreignKeys}`);
});

test("TC-INFRA-D1: insert / select / all 按表隔离", () => {
  const db = createD1Fixture().loadMigration();
  db.insert("user", userRow("u1", "a@example.com"));
  db.insert("user", userRow("u2", "b@example.com"));
  db.insert("rateLimit", { id: "r1", key: "login:a", count: 1, lastRequest: 1 });
  assert.equal(db.select("user").length, 2);
  assert.deepEqual(db.select("user", (row) => row.id === "u1").map((r) => r.email), ["a@example.com"]);
  assert.equal(db.all("rateLimit").length, 1);
});

test("TC-INFRA-D1: prepare().bind().first() 走 D1 参数语义", async () => {
  const db = createD1Fixture().loadMigration();
  db.insert("user", userRow("u1", "a@example.com"));
  db.insert("user", userRow("u2", "b@example.com"));
  const first = await db.prepare("select * from user where email = ?").bind("b@example.com").first();
  assert.equal(first?.id, "u2");
  const missing = await db.prepare("select * from user where id = ?").bind("missing").first();
  assert.equal(missing, null);
});

test("TC-INFRA-D1: 参数化 INSERT / UPDATE / DELETE 与 reset", async () => {
  const db = createD1Fixture().loadMigration();
  await db.prepare('insert into rateLimit ("id", "key", "count", "lastRequest") values (?, ?, ?, ?)')
    .bind("r1", "login:a", 3, 100)
    .run();
  await db.prepare('update rateLimit set "count" = ? where "key" = ?').bind(9, "login:a").run();
  assert.equal((await db.prepare("select * from rateLimit where key = ?").bind("login:a").first()).count, 9);
  await db.prepare("delete from rateLimit where key = ?").bind("login:a").run();
  assert.equal(db.all("rateLimit").length, 0);
  db.insert("user", userRow("u1", "a@example.com"));
  db.reset();
  assert.equal(db.all("user").length, 0);
});

// ---------------------------------------------------------------------------
// 邮件 outbox（FR-B57）
// ---------------------------------------------------------------------------

test("TC-INFRA-MAIL: 真实邮箱进入 outbox 并可查询", async () => {
  const sink = createMailSink();
  const result = await sink.send({ to: "student@example.com", template: "verify", subject: "Verify" });
  assert.equal(result.ok, true);
  assert.equal(sink.callCount(), 1);
  assert.equal(sink.forAddress("student@example.com").length, 1);
});

test("TC-INFRA-MAIL: 合成邮箱零发信且不可找回", async () => {
  const sink = createMailSink();
  const address = `wechat-u1${SYNTHETIC_EMAIL_DOMAIN}`;
  assert.equal(isSyntheticEmail(address), true);
  const result = await sink.send({ to: address, template: "reset-password" });
  assert.deepEqual({ ok: result.ok, skipped: result.skipped }, { ok: false, skipped: "synthetic" });
  assert.equal(sink.callCount(), 0);
  assert.deepEqual(sink.list(), []);
  sink.assertNeverSentTo(address);
});

test("TC-INFRA-MAIL: assertNeverSentTo 在误发时失败", async () => {
  const sink = createMailSink();
  await sink.send({ to: "a@example.com", template: "invite" });
  assert.throws(() => sink.assertNeverSentTo("a@example.com"), /unexpected mail/);
  sink.clear();
  assert.equal(sink.callCount(), 0);
});

// ---------------------------------------------------------------------------
// SMS mock
// ---------------------------------------------------------------------------

test("TC-INFRA-SMS: 首次发送成功，冷却期内拒绝", async () => {
  let now = 1_000_000;
  const sms = createSmsProvider({ now: () => now });
  assert.equal((await sms.send("+15550001", "123456")).ok, true);
  now += 1_000;
  const rejected = await sms.send("+15550001", "123456");
  assert.deepEqual({ ok: rejected.ok, reason: rejected.reason }, { ok: false, reason: "cooldown" });
  assert.equal(sms.stats("+15550001").sent, 1);
});

test("TC-INFRA-SMS: 日量熔断后可重置", async () => {
  let now = 1_000_000;
  const sms = createSmsProvider({ dailyLimit: 2, cooldownMs: 0, now: () => now });
  assert.equal((await sms.send("+15550002")).ok, true);
  assert.equal((await sms.send("+15550002")).ok, true);
  assert.equal((await sms.send("+15550002")).reason, "daily_limit");
  assert.equal(sms.stats("+15550002").rejected, 1);
  sms.reset();
  assert.equal((await sms.send("+15550002")).ok, true);
});

// ---------------------------------------------------------------------------
// Turnstile dummy
// ---------------------------------------------------------------------------

test("TC-INFRA-TURNSTILE: dummy site key 通过校验", async () => {
  const verifier = createTurnstileVerifier();
  assert.equal(TURNSTILE_DUMMY_SITE_KEY, "1x0000000000000000000000000000000AA");
  const result = verifier.assertVerified(await verifier.verify(TURNSTILE_DUMMY_SITE_KEY));
  assert.equal(result.success, true);
  assert.equal(result.hostname, "localhost");
});

test("TC-INFRA-TURNSTILE: 失败 / 缺失 / 超时三条路径", async () => {
  const verifier = createTurnstileVerifier();
  assert.deepEqual((await verifier.verify("fail"))["error-codes"], ["invalid-input-response"]);
  assert.deepEqual((await verifier.verify(""))["error-codes"], ["missing-input-response"]);
  await assert.rejects(() => verifier.verify("timeout"), { code: "ETIMEDOUT" });
  assert.throws(() => verifier.assertVerified({ success: false }), /verification failed/);
});
