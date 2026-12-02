// 安全回归用例（威胁模型 B-1 / B-10）
// 运行：node --test tests/regression/security.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeReturnTo, isSafePublicUrl, assertResolvedPublicHost } from "../../lib/url-guard.mjs";

// ---------------------------------------------------------------------------
// B-1：开放重定向（Tab / 换行 / 控制字符绕过，已复现）
// ---------------------------------------------------------------------------

test("TC-FR-B48-open-redirect: 正常站内路径原样保留", () => {
  assert.equal(sanitizeReturnTo("/dashboard?tab=1"), "/dashboard?tab=1");
});

test("TC-FR-B48-open-redirect: Tab 字符绕过被拒", () => {
  // WHATWG URL 会删掉 Tab：new URL("/\t/evil.com", "https://tenant.example") === https://evil.com/
  for (const value of ["/\t/evil.com", "/%09/evil.com", "/dash\tboard"]) {
    assert.equal(sanitizeReturnTo(value), "/admin", `should reject: ${JSON.stringify(value)}`);
  }
});

test("TC-FR-B48-open-redirect: 换行与回车绕过被拒", () => {
  for (const value of ["/\n/evil.com", "/\r/evil.com", "/%0a/evil.com", "/%0d/evil.com"]) {
    assert.equal(sanitizeReturnTo(value), "/admin", `should reject: ${JSON.stringify(value)}`);
  }
});

test("TC-FR-B48-open-redirect: 控制字符与空格被拒", () => {
  for (const value of ["/\x00/evil.com", "/\x1f/evil.com", "/ dashboard", "/dash board"]) {
    assert.equal(sanitizeReturnTo(value), "/admin", `should reject: ${JSON.stringify(value)}`);
  }
});

test("TC-FR-B48-open-redirect: 协议相对 URL 与反斜杠被拒", () => {
  for (const value of ["//evil.com", "/\\evil.com", "https://evil.com", "javascript:alert(1)"]) {
    assert.equal(sanitizeReturnTo(value), "/admin", `should reject: ${value}`);
  }
});

test("TC-FR-B48-open-redirect: 非字符串与空值回落", () => {
  for (const value of [undefined, null, 123, {}, "", "   "]) {
    assert.equal(sanitizeReturnTo(value), "/admin");
  }
});

// ---------------------------------------------------------------------------
// B-10：SSRF 出站校验
// ---------------------------------------------------------------------------

test("TC-FR-B48-ssrf: 公网 HTTPS URL 放行", () => {
  assert.equal(isSafePublicUrl("https://auth.api.band/.well-known/openid-configuration"), true);
  assert.equal(isSafePublicUrl("https://example.com/jwks"), true);
});

test("TC-FR-B48-ssrf: IPv4 私网/环回/链路本地全拒", () => {
  for (const host of ["127.0.0.1", "10.0.0.1", "192.168.1.1", "172.16.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0"]) {
    assert.equal(isSafePublicUrl(`https://${host}/`), false, `should reject ${host}`);
  }
});

test("TC-FR-B48-ssrf: IPv6 映射地址、6to4/Teredo 隧道与私网段全拒", () => {
  for (const host of [
    "[::ffff:127.0.0.1]",
    "[::ffff:1.1.1.1]",
    "[::ffff:0101:0101]",
    "[::ffff:7f00:1]",
    "[::ffff:c0a8:101]",
    "[::127.0.0.1]",
    "[2002:7f00:0001::1]",
    "[2002:a9fe:a9fe::1]",
    "[2001:0000:4136:e378:8000:63bf:3fff:fdd2]",
    "[2001:2::1]",
    "[2001:10::1]",
    "[2001:20::1]",
    "[fd00::1]",
    "[fc00::1]",
    "[fe80::1]",
    "[::1]",
    "[::]",
    "[2001:db8::1]",
    "[2001:0db8::1]",
    "[ff02::1]",
  ]) {
    assert.equal(isSafePublicUrl(`https://${host}/`), false, `should reject ${host}`);
  }
});

test("TC-FR-B48-ssrf: 2000::/3 全域单播放行（含 3fff 段）", () => {
  for (const host of ["[2000::1]", "[2606:4700::1111]", "[2fff::1]", "[3fff::1]"]) {
    assert.equal(isSafePublicUrl(`https://${host}/`), true, `should allow ${host}`);
  }
});

test("TC-FR-B48-ssrf: localhost 变体、FQDN 尾点绕过与 userinfo 被拒", () => {
  for (const value of [
    "https://localhost/",
    "https://localhost./",
    "https://foo.localhost/",
    "https://foo.localhost./",
    "https://x.internal/",
    "https://x.internal./",
    "https://127.0.0.1./",
    "https://user@evil.com/",
  ]) {
    assert.equal(isSafePublicUrl(value), false, `should reject ${value}`);
  }
});

test("TC-FR-B48-ssrf: 非 https 协议被拒（含明文 http）", () => {
  for (const value of [
    "file:///etc/passwd",
    "ftp://example.com/",
    "gopher://127.0.0.1/",
    "http://example.com/",
    "http://169.254.169.254/latest/meta-data/",
  ]) {
    assert.equal(isSafePublicUrl(value), false, `should reject ${value}`);
  }
});

test("TC-FR-B48-ssrf: DNS 解析到私网被拒（nip.io 绕过）", async () => {
  const resolver = async () => [{ address: "127.0.0.1", family: 4 }];
  await assert.rejects(
    () => assertResolvedPublicHost("127.0.0.1.nip.io", resolver),
    /DNS_RESOLVES_TO_PRIVATE/,
  );
});

test("TC-FR-B48-ssrf: DNS 解析到公网放行，无记录被拒", async () => {
  await assertResolvedPublicHost("auth.api.band", async () => [
    { address: "1.1.1.1", family: 4 },
    { address: "2606:4700::1111", family: 6 },
  ]);
  await assert.rejects(
    () => assertResolvedPublicHost("missing.example", async () => []),
    /DNS_NO_RECORD/,
  );
});

test("TC-FR-B48-ssrf: DNS 解析到 IPv6 私网被拒", async () => {
  await assert.rejects(
    () => assertResolvedPublicHost("evil.example", async () => [{ address: "fd00::1", family: 6 }]),
    /DNS_RESOLVES_TO_PRIVATE/,
  );
});

test("TC-FR-B14-policy-host: 治理层 policy 回调与出站地址校验同步拦截 6to4/Teredo/尾点与保留网段", async () => {
  const { isPrivateOrReservedHost, validateRedirectUris } = await import(
    "../../packages/governance/src/policy.ts"
  );

  for (const blockedHost of [
    "2002:7f00:1::1",
    "[2002:a9fe:a9fe::1]",
    "2001:0000:4136:e378:8000:63bf:3fff:fdd2",
    "2001:db8::1",
    "2001:2::1",
    "2001:10::1",
    "2001:20::1",
    "0100::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "192.0.0.1",
    "192.0.2.1",
    "198.18.0.1",
    "198.51.100.1",
    "203.0.113.1",
    "localhost.",
    "app.example.com.",
  ]) {
    assert.equal(
      isPrivateOrReservedHost(blockedHost),
      true,
      `governance isPrivateOrReservedHost should block ${blockedHost}`,
    );
  }

  for (const publicHost of ["app.example.com", "2606:4700::1111", "[3fff::1]", "8.8.8.8"]) {
    assert.equal(
      isPrivateOrReservedHost(publicHost),
      false,
      `governance isPrivateOrReservedHost should allow ${publicHost}`,
    );
  }

  assert.throws(
    () =>
      validateRedirectUris(["https://[2002:a9fe:a9fe::1]/callback"], {
        allowHttpLocalhost: false,
        requireSameHost: false,
      }),
    /内网|保留地址/,
  );
  assert.throws(
    () =>
      validateRedirectUris(["https://app.example.com./callback"], {
        allowHttpLocalhost: false,
        requireSameHost: false,
      }),
    /内网|保留地址/,
  );
});

