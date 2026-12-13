#!/usr/bin/env node
// 一条命令发版 / Git 钩子入口 / 新建更新碎片。配置见 release.config.json。
//   node scripts/release.mjs [--dry-run] [--same|--patch|--minor|--major|--set x.y.z] [--allow-empty] [--skip-verify] [--no-mirror]
//   node scripts/release.mjs --new-change <type> <slug> "<一句话说明>"
//   node scripts/release.mjs --hook pre-commit | pre-push <remote> <url>
//   node scripts/release.mjs --notes "<显示版本号，如 1.0.0 (20261209v3)>"   # 截取该版本的更新日志，供 GitHub Release 使用
//   node scripts/release.mjs --core-version
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CORE_VERSION, checkPreCommit, checkPrePush, extractSection, runRelease, writeFragment } from "./lib/release-core.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const config = { ...JSON.parse(readFileSync(join(root, "release.config.json"), "utf8")), root };
const argv = process.argv.slice(2);

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (argv[0] === "--core-version") {
  console.log(CORE_VERSION);
} else if (argv[0] === "--notes") {
  const display = argv[1];
  if (!display) fail("用法：node scripts/release.mjs --notes \"1.0.0 (20261209v3)\"");
  const text = readFileSync(join(root, config.changelogPath ?? "CHANGELOG.md"), "utf8");
  const section = extractSection(text, display);
  if (!section) fail(`[release] 更新日志里没有 ${display} 的章节（或章节为空）`);
  console.log(section);
} else if (argv[0] === "--hook") {
  const hook = argv[1];
  if (hook === "pre-commit") {
    const problems = checkPreCommit(root, config);
    if (problems.length) {
      fail(`[hook:pre-commit] 拒绝提交：\n- ${problems.join("\n- ")}\n日常开发不要改版本号；要发版请用 \`node scripts/release.mjs\``);
    }
  } else if (hook === "pre-push") {
    const stdin = readFileSync(0, "utf8").split("\n").filter(Boolean);
    const problems = checkPrePush(root, config, stdin, argv[2] || "origin");
    if (problems.length) fail(`[hook:pre-push] 拒绝推送：\n- ${problems.join("\n- ")}`);
  }
} else if (argv[0] === "--new-change") {
  const [, type, slug, ...text] = argv;
  if (!type || !slug || !text.length) fail('用法：node scripts/release.mjs --new-change <added|changed|fixed|security|removed|deprecated> <slug> "说明"');
  try {
    console.log(`已创建 ${writeFragment(root, { type, slug, body: text.join(" ") })}`);
  } catch (err) {
    fail(err.message);
  }
} else {
  runRelease(config, argv).catch((err) => fail(`[release] ${err.message}`));
}
