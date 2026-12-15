// 统一版本号单一真相源与全仓工作区 package.json 一致性回归测试。
// 运行：node --test tests/regression/version.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  APP_VERSION,
  BUILD_VERSION,
  DISPLAY_VERSION,
  GIT_TAG,
  DOCKER_TAG,
  DOCKER_FLOATING_TAG,
  parseSemver,
  compareSemver,
  parseBuildVersion,
  compareBuildVersion,
  computeNextBuildVersion,
} from "../../packages/contracts/src/index.ts";

const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

const WORKSPACE_PACKAGE_JSONS = [
  "package.json",
  "apps/admin/package.json",
  "apps/idp/package.json",
  "apps/portal/package.json",
  "packages/auth/package.json",
  "packages/contracts/package.json",
  "packages/events/package.json",
  "packages/governance/package.json",
  "packages/mailer/package.json",
  "packages/ui/package.json",
  "sdks/astro/package.json",
  "sdks/hono/package.json",
  "sdks/js/package.json",
  "sdks/next/package.json",
  "sdks/oidc-client/package.json",
  "sdks/pages/package.json",
  "sdks/react/package.json",
  "sdks/server/package.json",
  "sdks/web/package.json",
];

// ---------------------------------------------------------------------------
// SemVer 解析与比较
// ---------------------------------------------------------------------------

test("TC-VERSION-parse-semver: 支持标准、v 前缀、prerelease/build 与非法输入", () => {
  assert.deepEqual(parseSemver("0.1.0"), { major: 0, minor: 1, patch: 0 });
  assert.deepEqual(parseSemver("v1.2.3"), { major: 1, minor: 2, patch: 3 });
  assert.deepEqual(parseSemver(" 2.10.15-beta.1+build.9 "), {
    major: 2,
    minor: 10,
    patch: 15,
  });

  for (const invalid of [null, undefined, "", "   ", "0.1", "v1.2", "abc", "1.2.x"]) {
    assert.equal(parseSemver(invalid), null, `expected null for ${String(invalid)}`);
  }
});

test("TC-VERSION-compare-semver: 正确比较 major / minor / patch 与边界值", () => {
  assert.equal(compareSemver("0.1.0", "0.1.0"), 0);
  assert.equal(compareSemver("v0.1.0", "0.1.0"), 0);
  assert.equal(compareSemver("0.1.0", "0.1.1"), -1);
  assert.equal(compareSemver("0.1.1", "0.1.0"), 1);
  assert.equal(compareSemver("0.2.0", "0.10.0"), -1);
  assert.equal(compareSemver("1.0.0", "0.99.99"), 1);
  assert.equal(compareSemver("invalid", "0.1.0"), 0);
  assert.equal(compareSemver("0.1.0", "invalid"), 0);
});

// ---------------------------------------------------------------------------
// 日期构建号 YYYYMMDDvN 解析、比较与推进
// ---------------------------------------------------------------------------

test("TC-VERSION-parse-build: 校验 YYYYMMDDvN 格式与合法日历日期", () => {
  assert.deepEqual(parseBuildVersion("20261207v1"), { date: "20261207", seq: 1 });
  assert.deepEqual(parseBuildVersion(" 20240229v12 "), { date: "20240229", seq: 12 });

  for (const invalid of [
    null,
    undefined,
    "",
    "20261207",
    "20261207v0",
    "20261207v-1",
    "2026-12-07v1",
    "20261301v1",
    "20260010v1",
    "20260230v1",
    "20250229v1",
    "20261232v1",
  ]) {
    assert.equal(parseBuildVersion(invalid), null, `expected null for ${String(invalid)}`);
  }
});

test("TC-VERSION-compare-build: 正确比较跨日与同日多位序号（数值而非字典序）", () => {
  assert.equal(compareBuildVersion("20261207v1", "20261207v1"), 0);
  assert.equal(compareBuildVersion("20261207v1", "20261207v2"), -1);
  assert.equal(compareBuildVersion("20261207v2", "20261207v10"), -1);
  assert.equal(compareBuildVersion("20261207v10", "20261207v2"), 1);
  assert.equal(compareBuildVersion("20261207v9", "20261208v1"), -1);
  assert.equal(compareBuildVersion("20261208v1", "20261207v99"), 1);
  assert.equal(compareBuildVersion("bad", "20261207v1"), 0);
});

test("TC-VERSION-compute-next-build: 同日顺延、跨日重置、旧值缺省重置、非法日期报错", () => {
  // 同日顺延
  assert.equal(computeNextBuildVersion("20261207v1", "20261207"), "20261207v2");
  assert.equal(computeNextBuildVersion("20261207v9", "20261207"), "20261207v10");

  // 跨日重置为 v1
  assert.equal(computeNextBuildVersion("20261207v5", "20261208"), "20261208v1");
  assert.equal(computeNextBuildVersion("20261208v2", "20261207"), "20261207v1");

  // 旧值空或非法时重置为 v1
  assert.equal(computeNextBuildVersion(null, "20261207"), "20261207v1");
  assert.equal(computeNextBuildVersion(undefined, "20261207"), "20261207v1");
  assert.equal(computeNextBuildVersion("", "20261207"), "20261207v1");
  assert.equal(computeNextBuildVersion("not-a-build", "20261207"), "20261207v1");

  // 非法日期抛错
  for (const badDate of ["", "2026-12-07", "2026127", "20261301", "20260001", "20260230", "20261232"]) {
    assert.throws(
      () => computeNextBuildVersion("20261207v1", badDate),
      /Invalid (todayYyyymmdd|calendar date)/,
      `expected throw for "${badDate}"`,
    );
  }
});

// ---------------------------------------------------------------------------
// 单一真相源常量与全仓 19 个工作区 package.json 一致性
// ---------------------------------------------------------------------------

test("TC-VERSION-ssot-consistency: contracts 常量派生关系与 19 个工作区 package.json 完全一致", () => {
  const parsedVer = parseSemver(APP_VERSION);
  assert.ok(parsedVer, `APP_VERSION 必须是合法 SemVer: ${APP_VERSION}`);
  assert.ok(parseBuildVersion(BUILD_VERSION), `BUILD_VERSION 必须是合法 YYYYMMDDvN: ${BUILD_VERSION}`);

  assert.equal(DISPLAY_VERSION, `${APP_VERSION} (${BUILD_VERSION})`);
  assert.equal(GIT_TAG, `v${APP_VERSION}-${BUILD_VERSION}`);
  assert.equal(DOCKER_TAG, `${APP_VERSION}-${BUILD_VERSION}`);
  assert.equal(DOCKER_FLOATING_TAG, String(parsedVer.major));

  assert.equal(WORKSPACE_PACKAGE_JSONS.length, 19);
  for (const relPath of WORKSPACE_PACKAGE_JSONS) {
    const pkg = JSON.parse(readFileSync(join(repoRoot, relPath), "utf8"));
    assert.equal(pkg.version, APP_VERSION, `${relPath} version 与 APP_VERSION 不一致`);
    assert.equal(pkg.buildVersion, BUILD_VERSION, `${relPath} buildVersion 与 BUILD_VERSION 不一致`);
  }
});

test("TC-VERSION-bump-script-cli: bump-version.mjs --check 与 --dry-run 行为正确", () => {
  const checkOut = execFileSync(process.execPath, [join(repoRoot, "scripts/bump-version.mjs"), "--check"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  assert.match(checkOut, /\[version\] PASS/);
  assert.match(checkOut, /19\/19/);

  const sameDayOut = execFileSync(
    process.execPath,
    [
      join(repoRoot, "scripts/bump-version.mjs"),
      "--same",
      "--date",
      BUILD_VERSION.slice(0, 8),
      "--dry-run",
    ],
    { cwd: repoRoot, encoding: "utf8" },
  );
  const expectedNextSame = computeNextBuildVersion(BUILD_VERSION, BUILD_VERSION.slice(0, 8));
  assert.match(sameDayOut, /\[DRY-RUN\]/);
  assert.ok(
    sameDayOut.includes(`${APP_VERSION} (${expectedNextSame})`),
    `期望包含 ${APP_VERSION} (${expectedNextSame})，实际输出：\n${sameDayOut}`,
  );
});
