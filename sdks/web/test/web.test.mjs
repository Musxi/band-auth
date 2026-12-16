import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const testDir = dirname(fileURLToPath(import.meta.url));
const pkgRoot = dirname(testDir);
const distDir = join(pkgRoot, "dist");
const distIndex = join(distDir, "index.js");
assert.ok(existsSync(distIndex), "sdks/web/dist/index.js must be built before running tests");

const mod = await import("../dist/index.js");

test("web: SSR/Node 导入安全且导出预期 API", () => {
  assert.equal(typeof mod.defineBandAuthElements, "function");
  assert.equal(typeof mod.mountBandAuthModal, "function");
  assert.equal(typeof mod.BandAuthSigninModalElement, "function");
  assert.equal(typeof mod.buildHostedFallbackUrl, "function");
  assert.equal(typeof mod.sanitizeReturnTo, "function");
  // Node 无 DOM 时 define 是安全 no-op
  assert.doesNotThrow(() => mod.defineBandAuthElements());
  assert.throws(() => mod.mountBandAuthModal(null, {}), /DOM|target|document/i);
});

test("web: sanitizeReturnTo 仅放行站内相对路径", () => {
  const { sanitizeReturnTo, buildHostedFallbackUrl } = mod;
  assert.equal(sanitizeReturnTo("/dashboard"), "/dashboard");
  assert.equal(sanitizeReturnTo("/dashboard?x=1"), "/dashboard?x=1");
  for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "", "  ", null, undefined]) {
    assert.equal(sanitizeReturnTo(bad), "/");
  }
  assert.equal(sanitizeReturnTo("/foo\nbar"), "/");
  assert.equal(sanitizeReturnTo("javascript:alert(1)", "/home"), "/home");

  assert.equal(
    buildHostedFallbackUrl({ bffBasePath: "/api/auth/", returnTo: "/dashboard" }),
    "/api/auth/start?return_to=%2Fdashboard",
  );
  assert.equal(
    buildHostedFallbackUrl({ bffBasePath: "/api/auth", returnTo: "//evil.example" }),
    "/api/auth/start?return_to=%2F",
  );
  assert.equal(
    buildHostedFallbackUrl({ baseUrl: "https://auth.example.test/", clientId: "c1", returnTo: "/x" }),
    "https://auth.example.test/login?return_to=%2Fx&client_id=c1",
  );
  assert.equal(buildHostedFallbackUrl({ baseUrl: "javascript:alert(1)" }), null);
  assert.equal(buildHostedFallbackUrl({}), null);
  for (const badBff of ["//evil.example", "/\\evil.example", "https://evil.example/api"]) {
    assert.equal(
      buildHostedFallbackUrl({ bffBasePath: badBff, returnTo: "/dashboard" }),
      null,
      `必须拒绝危险 bffBasePath: ${badBff}`,
    );
  }
});

test("web: customCss 映射支持嵌套 at-rule 与选择器列表，expandCopy 防原型污染", async () => {
  const { mapCustomCssToShadow, expandCopy, normalizeBffBasePath, buildHostedFallbackUrl } = await import(
    "../src/modal-utils.ts"
  );
  const source = [
    ":root{--a:1}",
    "html, body{margin:0}",
    "@media (max-width:600px){:root{--b:2} body .x{color:red}}",
    "@supports (display:grid){html[data-x]{display:grid}}",
    "body.dark{color:white}",
  ].join("\n");
  const mapped = mapCustomCssToShadow(source);
  assert.match(mapped, /\.band-auth\{--a:1\}/);
  assert.match(mapped, /\.band-auth, \.band-auth\{margin:0\}/);
  assert.match(mapped, /@media \(max-width:600px\)\{\.band-auth\{--b:2\} \.band-auth \.x\{color:red\}\}/);
  assert.match(mapped, /@supports \(display:grid\)\{\.band-auth\[data-x\]\{display:grid\}\}/);
  assert.match(mapped, /\.band-auth\.dark\{color:white\}/);
  assert.doesNotMatch(mapped, /(^|[{}]\s*)(:root|html|body)(?=[\s,{.:#[>+~]|$])/m);

  const polluted = JSON.parse(
    '{"__proto__.polluted":"yes","constructor.prototype.polluted2":"yes","prototype.polluted3":"yes","login.title":"欢迎","login.subtitle":"安全登录","flatKey":"v"}',
  );
  const expanded = expandCopy(polluted);
  assert.equal({}.polluted, undefined);
  assert.equal({}.polluted2, undefined);
  assert.equal(Object.prototype.polluted3, undefined);
  assert.equal(expanded.login.title, "欢迎");
  assert.equal(expanded.login.subtitle, "安全登录");
  assert.equal(expanded.flatKey, "v");

  assert.equal(normalizeBffBasePath("/api/auth/"), "/api/auth");
  assert.equal(normalizeBffBasePath("api/auth"), "/api/auth");
  for (const bad of ["//evil.example", "/\\evil", "https://evil.example/x", "/a\nb"]) {
    assert.equal(normalizeBffBasePath(bad), "", `must reject ${JSON.stringify(bad)}`);
  }
  assert.equal(buildHostedFallbackUrl({ bffBasePath: "/api/auth/", returnTo: "/x" }), "/api/auth/start?return_to=%2Fx");
});

test("web: loader 体积预算且不静态/动态导入 React", () => {
  const code = readFileSync(distIndex, "utf8");
  const gzipBytes = gzipSync(code, { level: 9 }).length;
  assert.ok(gzipBytes <= 4 * 1024, `loader gzip ${gzipBytes}B exceeds 4096B`);
  assert.doesNotMatch(code, /from\s*["']react(?:\/|["'])/);
  assert.doesNotMatch(code, /from\s*["']react-dom/);
  assert.doesNotMatch(code, /from\s*["']@band-auth\/react/);
  const dynamicImports = [...code.matchAll(/import\(["']([^"']+)["']\)/g)].map((m) => m[1]);
  assert.equal(dynamicImports.length, 1);
  assert.match(dynamicImports[0], /^\.\/modal-bootstrap-[A-Za-z0-9_-]+\.js$/);
  assert.doesNotMatch(code, /react-dom|createRoot|jsx-runtime/i);
});

test("web: 弹窗 chunk 按需存在且体积在预算内", () => {
  const chunks = readdirSync(distDir).filter((name) => /^modal-bootstrap-.*\.js$/.test(name));
  assert.equal(chunks.length, 1);
  const chunkPath = join(distDir, chunks[0]);
  const code = readFileSync(chunkPath, "utf8");
  const gzipBytes = gzipSync(code, { level: 9 }).length;
  assert.ok(gzipBytes <= 182 * 1024, `modal chunk gzip ${gzipBytes}B exceeds 182KB`);
  // 运行时独立打包 React，宿主不依赖 React
  assert.match(code, /createRoot|react\.production|react-dom/i);
  // 运行时自包含：不应存在任何顶层 import，否则 loader 无法独立按需加载
  assert.doesNotMatch(code, /^\s*import\s/m);
});
