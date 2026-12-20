// 发版核心回归测试：北京时间跨日、构建号、更新碎片归档、章节截取、多机撞号与落后拒绝。
// 运行：node --test tests/regression/release-core.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  beijingDate,
  beijingStamp,
  bumpSemver,
  nextBuildFor,
  parseFragment,
  collectFragments,
  archiveFragments,
  extractSection,
  hasVersionSection,
  renderSection,
  parseReleaseArgs,
  runRelease,
  checkPreCommit,
  checkPrePush,
  writeFragment,
} from "../../scripts/lib/release-core.mjs";

const sh = (cwd, cmd) => {
  const r = spawnSync("sh", ["-c", cmd], { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${cmd}\n${r.stderr}`);
  return r.stdout.trim();
};

test("beijing-date: 北京时间跨日边界（UTC 16:00 即北京次日 0 点）", () => {
  assert.equal(beijingDate(new Date("2026-12-09T15:59:00Z")), "20261209");
  assert.equal(beijingDate(new Date("2026-12-09T16:00:00Z")), "20261210");
  assert.equal(beijingDate(new Date("2026-12-09T23:30:00Z")), "20261210");
  assert.equal(beijingStamp(new Date("2026-12-09T16:05:00Z")), "20261210-0005");
});

test("next-build: 以已有 Tag 为准取当天最大序号加一，换 semver 或换日从 v1 开始", () => {
  const tags = ["v1.0.0-20261209v1", "v1.0.0-20261209v2", "v1.0.0-20261209v10", "v0.9.0-20261209v7", "v1.0.0-20261208v5"];
  assert.equal(nextBuildFor(tags, "1.0.0", "20261209"), "20261209v11");
  assert.equal(nextBuildFor(tags, "1.0.0", "20261210"), "20261210v1");
  assert.equal(nextBuildFor(tags, "1.1.0", "20261209"), "20261209v1");
  assert.equal(nextBuildFor([], "1.0.0", "20261209"), "20261209v1");
  assert.throws(() => nextBuildFor(tags, "1.0.0", "20261301"), /日期非法/);
});

test("bump-semver: same/patch/minor/major/set", () => {
  assert.equal(bumpSemver("1.2.3", "same"), "1.2.3");
  assert.equal(bumpSemver("1.2.3", "patch"), "1.2.4");
  assert.equal(bumpSemver("1.2.3", "minor"), "1.3.0");
  assert.equal(bumpSemver("1.2.3", "major"), "2.0.0");
  assert.equal(bumpSemver("1.2.3", "set", "3.0.1"), "3.0.1");
  assert.throws(() => bumpSemver("1.2.3", "set", "x"), /合法/);
});

test("fragment: 解析、类型校验、Public Agent 小节拆分", () => {
  const f = parseFragment("---\ntype: fixed\n---\n修复登录\n\n- 上线动作：无\n\n## Public Agent (EN)\nFixed login.\n", "a.md");
  assert.equal(f.type, "fixed");
  assert.match(f.body, /修复登录/);
  assert.ok(!f.body.includes("Public Agent"));
  assert.equal(f.publicBody, "Fixed login.");
  assert.throws(() => parseFragment("---\ntype: oops\n---\nx", "b.md"), /type 必须是/);
  assert.throws(() => parseFragment("没有头", "c.md"), /front matter/);
  assert.throws(() => parseFragment("---\ntype: added\n---\n\n", "d.md"), /正文为空/);
});

test("changelog: 渲染、插入、截取章节（带括号与不带括号两种标题）", () => {
  const fragments = [
    { type: "fixed", body: "修复 A\n\n- 上线动作：无" },
    { type: "added", body: "新增 B" },
  ];
  const section = renderSection({ display: "1.0.0 (20261210v1)", dateISO: "2026-12-10", fragments });
  assert.match(section, /^## \[1\.0\.0 \(20261210v1\)\] - 2026-12-10/);
  assert.ok(section.indexOf("### Added") < section.indexOf("### Fixed"));
  assert.match(section, /- 修复 A\n\n {2}- 上线动作：无/);

  const text = `# Changelog\n\n${section}\n## 1.0.0 (20261209v1)\n\n### Fixed\n- 旧\n`;
  assert.ok(hasVersionSection(text, "1.0.0 (20261210v1)"));
  assert.ok(hasVersionSection(text, "1.0.0 (20261209v1)"));
  assert.ok(!hasVersionSection(text, "1.0.0 (20261211v1)"));
  const extracted = extractSection(text, "1.0.0 (20261210v1)");
  assert.match(extracted, /新增 B/);
  assert.ok(!extracted.includes("旧"));
  assert.equal(extractSection(text, "9.9.9 (20260101v1)"), null);
});

test("archive: 空碎片默认拒绝、--allow-empty 写占位、公开日志只收 Public 小节", () => {
  const root = mkdtempSync(join(tmpdir(), "rel-arch-"));
  try {
    mkdirSync(join(root, ".changes/unreleased"), { recursive: true });
    mkdirSync(join(root, "agent"), { recursive: true });
    writeFileSync(join(root, "CHANGELOG.md"), "# Changelog\n\n## [1.0.0 (20261209v1)] - 2026-12-09\n\n### Added\n- 旧\n");
    writeFileSync(join(root, "agent/CHANGELOG.md"), "# Changelog\n\n## 1.0.0 (20261209v1)\n\nInitial.\n");

    assert.throws(
      () => archiveFragments({ root, fragments: [], display: "1.0.0 (20261210v1)", dateISO: "2026-12-10" }),
      /没有待发版/,
    );

    writeFileSync(join(root, ".changes/unreleased/20261210-0900-a.md"), "---\ntype: fixed\n---\n私有改动\n");
    writeFileSync(
      join(root, ".changes/unreleased/20261210-0901-b.md"),
      "---\ntype: added\n---\n带公开说明的改动\n\n## Public Agent (EN)\nAdded a public thing.\n",
    );
    const fragments = collectFragments(root);
    assert.equal(fragments.length, 2);
    archiveFragments({
      root,
      fragments,
      display: "1.0.0 (20261210v1)",
      dateISO: "2026-12-10",
      publicChangelog: { path: "agent/CHANGELOG.md" },
    });
    const priv = readFileSync(join(root, "CHANGELOG.md"), "utf8");
    const pub = readFileSync(join(root, "agent/CHANGELOG.md"), "utf8");
    assert.ok(priv.indexOf("1.0.0 (20261210v1)") < priv.indexOf("1.0.0 (20261209v1)"));
    assert.match(priv, /私有改动/);
    assert.match(pub, /^## 1\.0\.0 \(20261210v1\)$/m);
    assert.match(pub, /Added a public thing\./);
    assert.ok(!pub.includes("私有改动"));
    assert.ok(!existsSync(join(root, ".changes/unreleased/20261210-0900-a.md")));
    assert.equal(collectFragments(root).length, 0);

    archiveFragments({ root, fragments: [], display: "1.0.0 (20261210v2)", dateISO: "2026-12-10", allowEmpty: true });
    assert.match(readFileSync(join(root, "CHANGELOG.md"), "utf8"), /维护构建/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("args: 参数解析与校验", () => {
  assert.equal(parseReleaseArgs(["--patch", "--dry-run"]).mode, "patch");
  assert.equal(parseReleaseArgs(["--set", "2.0.0"]).set, "2.0.0");
  assert.throws(() => parseReleaseArgs(["--date", "2026-12-10"]), /YYYYMMDD/);
  assert.throws(() => parseReleaseArgs(["--build", "bad"]), /YYYYMMDDvN/);
  assert.throws(() => parseReleaseArgs(["--nope"]), /未知参数/);
});

// ---------------------------------------------------------------------------
// 集成：用临时裸仓库模拟 origin，两个克隆模拟 MacBook 与 iMac
// ---------------------------------------------------------------------------

const BUMP_FIXTURE = `import { readFileSync, writeFileSync } from "node:fs";
const a = process.argv.slice(2);
const val = (k) => a[a.indexOf(k) + 1];
const build = val("--build");
const src = readFileSync("version.ts", "utf8");
let ver = /APP_VERSION = "([^"]+)"/.exec(src)[1];
if (a.includes("--patch")) { const p = ver.split("."); p[2] = String(Number(p[2]) + 1); ver = p.join("."); }
writeFileSync("version.ts", [
  \`export const APP_VERSION = "\${ver}";\`,
  \`export const BUILD_VERSION = "\${build}";\`,
  \`export const DISPLAY_VERSION = "\${ver} (\${build})";\`,
  \`export const GIT_TAG = "v\${ver}-\${build}";\`, ""].join("\\n"));
`;

function makeWorld() {
  const base = mkdtempSync(join(tmpdir(), "rel-world-"));
  const origin = join(base, "origin.git");
  sh(base, `git init -q --bare -b main ${origin}`);
  const seed = join(base, "seed");
  sh(base, `git clone -q ${origin} seed`);
  sh(seed, "git config user.name t && git config user.email t@t && git checkout -q -b main");
  mkdirSync(join(seed, "scripts"), { recursive: true });
  mkdirSync(join(seed, ".changes/unreleased"), { recursive: true });
  writeFileSync(join(seed, "scripts/bump-version.mjs"), BUMP_FIXTURE);
  writeFileSync(
    join(seed, "version.ts"),
    'export const APP_VERSION = "1.0.0";\nexport const BUILD_VERSION = "20261209v1";\nexport const DISPLAY_VERSION = "1.0.0 (20261209v1)";\nexport const GIT_TAG = "v1.0.0-20261209v1";\n',
  );
  writeFileSync(join(seed, "CHANGELOG.md"), "# Changelog\n\n## [1.0.0 (20261209v1)] - 2026-12-09\n\n### Added\n- 初始\n");
  writeFileSync(join(seed, ".changes/unreleased/.gitkeep"), "");
  sh(seed, "git add -A && git commit -q -m init && git tag -a v1.0.0-20261209v1 -m r && git push -q origin main --tags");
  const clone = (name) => {
    sh(base, `git clone -q ${origin} ${name}`);
    sh(join(base, name), "git config user.name t && git config user.email t@t");
    mkdirSync(join(base, name, ".changes/unreleased"), { recursive: true });
    return join(base, name);
  };
  return { base, origin, mac: clone("mac"), imac: clone("imac") };
}

const cfg = (root, extra = {}) => ({
  root,
  versionFile: "version.ts",
  bumpScript: "scripts/bump-version.mjs",
  changelogPath: "CHANGELOG.md",
  verify: [],
  afterVerify: [],
  mirrors: [],
  ...extra,
});
const silent = () => {};

test("release 集成：dry-run 不改文件；真发版后 Tag、日志、版本文件一致；碎片被清空", async () => {
  const w = makeWorld();
  try {
    writeFragment(w.mac, { type: "fixed", slug: "login", body: "修复登录" }, new Date("2026-12-10T01:00:00Z"));
    sh(w.mac, "git add -A && git commit -q -m 'fix login' && git push -q origin main");

    const dry = await runRelease(cfg(w.mac), ["--dry-run", "--date", "20261210"], silent);
    assert.equal(dry.build, "20261210v1");
    assert.equal(sh(w.mac, "git status --porcelain"), "");
    assert.equal(sh(w.mac, "git tag -l v1.0.0-20261210v1"), "");

    const res = await runRelease(cfg(w.mac), ["--date", "20261210"], silent);
    assert.equal(res.gitTag, "v1.0.0-20261210v1");
    assert.match(sh(w.origin, "git tag -l"), /v1\.0\.0-20261210v1/);
    assert.match(readFileSync(join(w.mac, "version.ts"), "utf8"), /20261210v1/);
    const log = readFileSync(join(w.mac, "CHANGELOG.md"), "utf8");
    assert.ok(hasVersionSection(log, "1.0.0 (20261210v1)"));
    assert.match(log, /修复登录/);
    assert.equal(collectFragments(w.mac).length, 0);
    assert.equal(sh(w.mac, "git status --porcelain"), "");
    assert.equal(sh(w.mac, "git rev-parse HEAD"), sh(w.origin, "git rev-parse main"));
  } finally {
    rmSync(w.base, { recursive: true, force: true });
  }
});

test("release 集成：另一台机器先发版后，本机落后被拒绝；拉取后同日再发得到 v2", async () => {
  const w = makeWorld();
  try {
    writeFragment(w.mac, { type: "added", slug: "a", body: "A 功能" }, new Date("2026-12-10T01:00:00Z"));
    sh(w.mac, "git add -A && git commit -q -m a && git push -q origin main");
    sh(w.imac, "git pull -q --rebase origin main");

    await runRelease(cfg(w.mac), ["--date", "20261210"], silent);

    writeFragment(w.imac, { type: "fixed", slug: "b", body: "B 修复" }, new Date("2026-12-10T02:00:00Z"));
    sh(w.imac, "git add -A && git commit -q -m b");
    await assert.rejects(() => runRelease(cfg(w.imac), ["--date", "20261210"], silent), /落后/);

    sh(w.imac, "git pull -q --rebase origin main");
    const res = await runRelease(cfg(w.imac), ["--date", "20261210"], silent);
    assert.equal(res.build, "20261210v2");
    assert.match(sh(w.origin, "git tag -l"), /v1\.0\.0-20261210v2/);
  } finally {
    rmSync(w.base, { recursive: true, force: true });
  }
});

test("release 集成：推送瞬间被另一台机器抢先占用 Tag，自动回滚并重算为 v2", async () => {
  const w = makeWorld();
  try {
    writeFragment(w.mac, { type: "added", slug: "a", body: "A 功能" }, new Date("2026-12-10T01:00:00Z"));
    sh(w.mac, "git add -A && git commit -q -m a && git push -q origin main");
    let injected = false;
    const res = await runRelease(
      cfg(w.mac, {
        beforePush: (meta) => {
          if (injected) return;
          injected = true;
          // 模拟另一台机器在此刻抢先把同名 Tag 推上去
          sh(w.imac, "git pull -q --rebase origin main");
          sh(w.imac, `git tag ${meta.gitTag} && git push -q origin refs/tags/${meta.gitTag}`);
        },
      }),
      ["--date", "20261210"],
      silent,
    );
    assert.equal(res.build, "20261210v2");
    assert.equal(sh(w.mac, "git status --porcelain"), "");
    assert.match(sh(w.origin, "git tag -l"), /v1\.0\.0-20261210v2/);
  } finally {
    rmSync(w.base, { recursive: true, force: true });
  }
});

test("release 集成：中途校验失败时回滚到发版前，碎片和版本文件原样恢复", async () => {
  const w = makeWorld();
  try {
    writeFragment(w.mac, { type: "added", slug: "a", body: "A 功能" }, new Date("2026-12-10T01:00:00Z"));
    sh(w.mac, "git add -A && git commit -q -m a && git push -q origin main");
    const before = sh(w.mac, "git rev-parse HEAD");
    await assert.rejects(() => runRelease(cfg(w.mac, { verify: ["exit 7"] }), ["--date", "20261210"], silent), /已回滚/);
    await assert.rejects(
      () => runRelease(cfg(w.mac, { afterCommit: ["exit 8"] }), ["--date", "20261210"], silent),
      /退出码 8/,
    );
    assert.equal(sh(w.mac, "git tag -l v1.0.0-20261210v1"), "");
    assert.equal(sh(w.mac, "git rev-parse origin/main"), before);
    assert.equal(sh(w.mac, "git rev-parse HEAD"), before);
    assert.equal(sh(w.mac, "git status --porcelain"), "");
    assert.equal(collectFragments(w.mac).length, 1);
    assert.match(readFileSync(join(w.mac, "version.ts"), "utf8"), /20261209v1/);
  } finally {
    rmSync(w.base, { recursive: true, force: true });
  }
});

test("钩子：非 release 发起的版本字段修改被拒；pre-push 核对 Tag 与更新日志", async () => {
  const w = makeWorld();
  try {
    const config = cfg(w.mac);
    writeFileSync(
      join(w.mac, "version.ts"),
      'export const APP_VERSION = "1.0.0";\nexport const BUILD_VERSION = "20261209v9";\nexport const DISPLAY_VERSION = "1.0.0 (20261209v9)";\nexport const GIT_TAG = "v1.0.0-20261209v9";\n',
    );
    sh(w.mac, "git add version.ts");
    assert.ok(checkPreCommit(w.mac, config, {}).length > 0);
    assert.deepEqual(checkPreCommit(w.mac, config, { RELEASE_IN_PROGRESS: "1" }), []);
    sh(w.mac, "git reset -q --hard");

    const head = sh(w.mac, "git rev-parse HEAD");
    const ok = checkPrePush(w.mac, config, [`refs/tags/v1.0.0-20261209v1 ${head} refs/tags/v1.0.0-20261209v1 ${"0".repeat(40)}`]);
    assert.deepEqual(ok, []);
    const mismatch = checkPrePush(w.mac, config, [`refs/tags/v1.0.0-20261209v2 ${head} refs/tags/v1.0.0-20261209v2 ${"0".repeat(40)}`]);
    assert.ok(mismatch.some((p) => /不一致/.test(p)));
  } finally {
    rmSync(w.base, { recursive: true, force: true });
  }
});

test("pre-push：推送 origin 前要求 main 与 Tag 已同步到 gitee（Gitee 优先）", async () => {
  const w = makeWorld();
  try {
    const gitee = join(w.base, "gitee.git");
    sh(w.base, `git init -q --bare -b main ${gitee}`);
    sh(w.mac, `git remote add gitee ${gitee}`);
    sh(w.mac, "git push -q gitee main --tags");
    const config = cfg(w.mac, { prePushRemotes: ["gitee"] });
    writeFileSync(join(w.mac, "notes.txt"), "a\n");
    sh(w.mac, "git add notes.txt && git commit -q -m next");
    const head = sh(w.mac, "git rev-parse HEAD");
    const zero = "0".repeat(40);
    const line = `refs/heads/main ${head} refs/heads/main ${zero}`;
    const blocked = checkPrePush(w.mac, config, [line], "origin");
    assert.ok(blocked.some((p) => /gitee/.test(p) && /尚未同步/.test(p)));
    assert.deepEqual(checkPrePush(w.mac, config, [line], "gitee"), []);
    sh(w.mac, "git push -q gitee main");
    assert.deepEqual(checkPrePush(w.mac, config, [line], "origin"), []);

    sh(w.mac, "git tag -a v1.0.0-20261210v1 -m r");
    const tagSha = sh(w.mac, "git rev-parse refs/tags/v1.0.0-20261210v1");
    const tagLine = `refs/tags/v1.0.0-20261210v1 ${tagSha} refs/tags/v1.0.0-20261210v1 ${zero}`;
    const tagBlocked = checkPrePush(w.mac, config, [tagLine], "origin");
    assert.ok(tagBlocked.some((p) => /gitee/.test(p) && /缺少/.test(p)));
    sh(w.mac, "git push -q gitee refs/tags/v1.0.0-20261210v1");
    const tagOk = checkPrePush(w.mac, config, [tagLine], "origin");
    assert.ok(!tagOk.some((p) => /gitee/.test(p)));
  } finally {
    rmSync(w.base, { recursive: true, force: true });
  }
});
