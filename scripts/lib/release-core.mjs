// 四仓共用的发版核心（零依赖，Node >= 20）。母版位于 auth-api-band（公开仓库，内容不得出现任何私有站点名）。
// 其余仓库复制本文件；改动只在母版进行，再整份复制，复制后用 `node scripts/release.mjs --core-version` 核对版本号。
//
// 职责：
//   - 构建号（YYYYMMDDvN）按北京时间计算，序号以 origin 上已有 Tag 为准，防止多台机器撞号
//   - 前置检查：必须在 main、工作区干净、不落后于 origin/main
//   - 更新日志：把 .changes/unreleased/*.md 碎片归档进 CHANGELOG.md
//   - 一条命令完成：升版本 → 归档日志 → 校验 → 提交 → 打 Tag → 原子推送（撞号自动回滚重算）
//   - Git 钩子的判断逻辑（pre-commit / pre-push），供 .githooks/ 调用
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, unlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { join, basename } from "node:path";

export const CORE_VERSION = "1.0.0";
export const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;
export const BUILD_RE = /^(\d{8})v([1-9]\d*)$/;
export const CHANGE_TYPES = ["added", "changed", "fixed", "security", "removed", "deprecated"];
const TYPE_TITLES = {
  added: "Added",
  changed: "Changed",
  fixed: "Fixed",
  security: "Security",
  removed: "Removed",
  deprecated: "Deprecated",
};
export const PUBLIC_SECTION_RE = /^## Public Agent \(EN\)[ \t]*\r?\n([\s\S]*)$/m;

// ---------------------------------------------------------------------------
// 时间：统一使用北京时间
// ---------------------------------------------------------------------------

function beijingParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const pick = (type) => parts.find((p) => p.type === type).value;
  return { y: pick("year"), m: pick("month"), d: pick("day"), hh: pick("hour"), mm: pick("minute") };
}

/** 北京日期，格式 YYYYMMDD */
export function beijingDate(now = new Date()) {
  const { y, m, d } = beijingParts(now);
  return `${y}${m}${d}`;
}

/** 北京日期，格式 YYYY-MM-DD */
export function beijingDateISO(now = new Date()) {
  const { y, m, d } = beijingParts(now);
  return `${y}-${m}-${d}`;
}

/** 碎片文件名用时间戳 YYYYMMDD-HHmm（北京时间） */
export function beijingStamp(now = new Date()) {
  const { y, m, d, hh, mm } = beijingParts(now);
  return `${y}${m}${d}-${hh}${mm}`;
}

export function isValidDateStr(str) {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(str);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

// ---------------------------------------------------------------------------
// 版本号
// ---------------------------------------------------------------------------

export function bumpSemver(current, mode, explicit) {
  if (mode === "set") {
    if (!SEMVER_RE.test(explicit ?? "")) throw new Error(`--set 需要合法 x.y.z，收到：${explicit}`);
    return explicit;
  }
  const m = SEMVER_RE.exec(current);
  if (!m) throw new Error(`当前版本号格式非法：${current}`);
  const [maj, min, pat] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mode === "major") return `${maj + 1}.0.0`;
  if (mode === "minor") return `${maj}.${min + 1}.0`;
  if (mode === "patch") return `${maj}.${min}.${pat + 1}`;
  return current;
}

/**
 * 计算下一个构建号。tags 是远端与本地已有的全部 Tag 名。
 * 同一个 semver、同一天已有 vN，则取最大 N+1；否则从 v1 开始。
 */
export function nextBuildFor(tags, semver, date) {
  if (!isValidDateStr(date)) throw new Error(`日期非法（期望 YYYYMMDD）：${date}`);
  const prefix = `v${semver}-${date}v`;
  let max = 0;
  for (const tag of tags) {
    if (!tag.startsWith(prefix)) continue;
    const seq = Number(tag.slice(prefix.length));
    if (Number.isInteger(seq) && seq > max) max = seq;
  }
  return `${date}v${max + 1}`;
}

export function deriveMeta(version, build) {
  return {
    version,
    build,
    display: `${version} (${build})`,
    gitTag: `v${version}-${build}`,
  };
}

export function readVersionTs(root, relPath) {
  const text = readFileSync(join(root, relPath), "utf8");
  const pick = (name) => new RegExp(`export\\s+const\\s+${name}\\s*=\\s*"([^"]+)"`).exec(text)?.[1] ?? null;
  const version = pick("APP_VERSION");
  const build = pick("BUILD_VERSION");
  if (!version || !build) throw new Error(`无法从 ${relPath} 解析 APP_VERSION / BUILD_VERSION`);
  return { version, build, display: pick("DISPLAY_VERSION"), gitTag: pick("GIT_TAG") };
}

// ---------------------------------------------------------------------------
// Git
// ---------------------------------------------------------------------------

export function git(root, args, { allowFail = false, input } = {}) {
  const res = spawnSync("git", args, { cwd: root, encoding: "utf8", input });
  if (res.status !== 0 && !allowFail) {
    throw new Error(`git ${args.join(" ")} 失败：${(res.stderr || res.stdout || "").trim()}`);
  }
  return { status: res.status, stdout: (res.stdout || "").trim(), stderr: (res.stderr || "").trim() };
}

/** 远端与本地 Tag 的并集。连不上远端直接报错，绝不在本地凭空猜测。 */
export function listAllTags(root, remote = "origin") {
  const remoteRes = git(root, ["ls-remote", "--tags", "--refs", remote], { allowFail: true });
  if (remoteRes.status !== 0) {
    throw new Error(`无法读取远端 ${remote} 的 Tag（网络或权限问题）：${remoteRes.stderr}`);
  }
  const names = new Set();
  for (const line of remoteRes.stdout.split("\n")) {
    const m = /refs\/tags\/(.+)$/.exec(line.trim());
    if (m) names.add(m[1]);
  }
  for (const t of git(root, ["tag", "-l"]).stdout.split("\n")) {
    if (t.trim()) names.add(t.trim());
  }
  return [...names];
}

export function remoteHasTag(root, tag, remote = "origin") {
  const res = git(root, ["ls-remote", "--tags", "--refs", remote, `refs/tags/${tag}`], { allowFail: true });
  return res.status === 0 && res.stdout.length > 0;
}

export function preflight(root, { remote = "origin", branch = "main", prePushRemotes = [] } = {}) {
  const current = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).stdout;
  if (current !== branch) throw new Error(`必须在 ${branch} 分支发版，当前在 ${current}`);
  const dirty = git(root, ["status", "--porcelain"]).stdout;
  if (dirty) {
    const sample = dirty.split("\n").slice(0, 8).join("\n");
    throw new Error(`工作区不干净，请先提交或处理这些改动再发版：\n${sample}`);
  }
  const fetched = git(root, ["fetch", remote, branch, "--quiet"], { allowFail: true });
  if (fetched.status !== 0) throw new Error(`无法从 ${remote} 拉取 ${branch}：${fetched.stderr}`);
  const behind = Number(git(root, ["rev-list", "--count", `HEAD..${remote}/${branch}`]).stdout);
  if (behind > 0) {
    throw new Error(`本地落后 ${remote}/${branch} ${behind} 个提交（可能另一台机器已推送），先执行 git pull --rebase 再发版`);
  }
  for (const pre of prePushRemotes) {
    if (!pre || pre === remote) continue;
    const pf = git(root, ["fetch", pre, branch, "--quiet"], { allowFail: true });
    if (pf.status !== 0) throw new Error(`无法从 ${pre} 拉取 ${branch}：${pf.stderr}`);
    const preBehind = Number(git(root, ["rev-list", "--count", `HEAD..${pre}/${branch}`]).stdout);
    if (preBehind > 0) {
      throw new Error(`本地落后 ${pre}/${branch} ${preBehind} 个提交，先同步 ${pre} 再发版`);
    }
  }
}

// ---------------------------------------------------------------------------
// 更新日志碎片
// ---------------------------------------------------------------------------

export function parseFragment(text, fileName = "fragment") {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error(`${fileName}: 缺少 front matter（--- type: fixed ---）`);
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_]+)\s*:\s*(.*)$/.exec(line.trim());
    if (kv) meta[kv[1]] = kv[2].trim();
  }
  if (!CHANGE_TYPES.includes(meta.type)) {
    throw new Error(`${fileName}: type 必须是 ${CHANGE_TYPES.join(" / ")}，收到 "${meta.type ?? ""}"`);
  }
  let body = m[2].trim();
  if (!body) throw new Error(`${fileName}: 正文为空`);
  let publicBody = null;
  const pub = PUBLIC_SECTION_RE.exec(body);
  if (pub) {
    publicBody = pub[1].trim() || null;
    body = body.slice(0, pub.index).trim();
  }
  if (!body) throw new Error(`${fileName}: 去掉 Public Agent 小节后正文为空`);
  return { type: meta.type, body, publicBody, fileName };
}

export function collectFragments(root, dir = ".changes/unreleased") {
  const abs = join(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs)
    .filter((f) => f.endsWith(".md") && f.toLowerCase() !== "readme.md")
    .sort()
    .map((f) => ({ ...parseFragment(readFileSync(join(abs, f), "utf8"), f), absPath: join(abs, f) }));
}

function renderBullets(items) {
  return items
    .map((body) => {
      const lines = body.split(/\r?\n/);
      return [`- ${lines[0]}`, ...lines.slice(1).map((l) => (l.length ? `  ${l}` : l))].join("\n");
    })
    .join("\n");
}

/** 渲染一个版本章节。bracket=false 时用于对外开源日志（无方括号、无日期）。 */
export function renderSection({ display, dateISO, fragments, field = "body", bracket = true, withDate = true }) {
  const heading = bracket ? `## [${display}]${withDate ? ` - ${dateISO}` : ""}` : `## ${display}`;
  const out = [heading, ""];
  for (const type of CHANGE_TYPES) {
    const items = fragments.filter((f) => f.type === type && f[field]).map((f) => f[field]);
    if (!items.length) continue;
    out.push(`### ${TYPE_TITLES[type]}`, renderBullets(items), "");
  }
  return out.join("\n");
}

export function insertSection(text, section) {
  const idx = text.search(/^## /m);
  if (idx === -1) return `${text.replace(/\s*$/, "\n")}\n${section}\n`;
  return `${text.slice(0, idx)}${section}\n${text.slice(idx)}`;
}

function versionHeadingRe(display) {
  const esc = display.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^##\\s+\\[?${esc}\\]?(?:\\s|$)`, "m");
}

export function hasVersionSection(text, display) {
  return versionHeadingRe(display).test(text);
}

/** 截取指定版本章节正文（不含标题）。找不到返回 null。 */
export function extractSection(text, display) {
  const re = versionHeadingRe(display);
  const m = re.exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const nl = rest.indexOf("\n");
  const afterHeading = nl === -1 ? "" : rest.slice(nl + 1);
  const next = afterHeading.search(/^## /m);
  return (next === -1 ? afterHeading : afterHeading.slice(0, next)).trim();
}

export function archiveFragments({ root, fragments, display, dateISO, changelogPath = "CHANGELOG.md", publicChangelog = null, allowEmpty = false }) {
  if (!fragments.length && !allowEmpty) {
    throw new Error("没有待发版的更新碎片（.changes/unreleased/ 为空）。先写碎片，或加 --allow-empty 只推进构建号");
  }
  const effective = fragments.length
    ? fragments
    : [{ type: "changed", body: "维护构建：仅推进版本号，无功能变更记录", publicBody: null }];
  const abs = join(root, changelogPath);
  const base = existsSync(abs) ? readFileSync(abs, "utf8") : "# Changelog\n\n";
  if (hasVersionSection(base, display)) throw new Error(`${changelogPath} 已存在 ${display} 章节`);
  writeFileSync(abs, insertSection(base, renderSection({ display, dateISO, fragments: effective })));

  if (publicChangelog) {
    const pubFragments = fragments.filter((f) => f.publicBody);
    if (pubFragments.length) {
      const pubAbs = join(root, publicChangelog.path);
      const pubBase = existsSync(pubAbs) ? readFileSync(pubAbs, "utf8") : "# Changelog\n\n";
      if (!hasVersionSection(pubBase, display)) {
        const section = renderSection({ display, dateISO, fragments: pubFragments, field: "publicBody", bracket: false, withDate: false });
        writeFileSync(pubAbs, insertSection(pubBase, section));
      }
    }
  }
  for (const f of fragments) unlinkSync(f.absPath);
}

// ---------------------------------------------------------------------------
// Git 钩子判断逻辑
// ---------------------------------------------------------------------------

/** pre-commit：非 release 发起的提交不能改版本字段。返回错误信息数组。 */
export function checkPreCommit(root, config, env = process.env) {
  if (env.RELEASE_IN_PROGRESS === "1") return [];
  const staged = git(root, ["diff", "--cached", "--name-only"]).stdout.split("\n").filter(Boolean);
  const problems = [];
  for (const file of staged) {
    if (file === config.versionFile) {
      problems.push(`${file}：版本号只能由 release 命令修改`);
      continue;
    }
    if (basename(file) === "package.json") {
      const existed = git(root, ["cat-file", "-e", `HEAD:${file}`], { allowFail: true });
      if (existed.status !== 0) continue;
      const diff = git(root, ["diff", "--cached", "-U0", "--", file]).stdout;
      if (/^[+-]\s*"(version|buildVersion)"\s*:/m.test(diff)) {
        problems.push(`${file}：version / buildVersion 只能由 release 命令修改`);
      }
    }
  }
  return problems;
}

/** pre-push：推 v* Tag 时核对 Tag、版本文件与更新日志。stdinLines 是 git 传给钩子的每行。 */
export function checkPrePush(root, config, stdinLines, remote = "origin") {
  const problems = [];
  const branch = config.branch ?? "main";
  const requiredRemotes = (config.prePushRemotes ?? []).filter((r) => r && r !== remote);
  for (const required of requiredRemotes) {
    const lsRemote = git(root, ["ls-remote", required], { allowFail: true });
    if (lsRemote.status !== 0) {
      problems.push(`无法校验前置远端 ${required}（${lsRemote.stderr || "ls-remote 失败"}）：推送 ${remote} 前必须先同步 ${required}`);
      continue;
    }
    const refs = new Map();
    for (const line of lsRemote.stdout.split("\n")) {
      const [sha, ref] = line.trim().split(/\s+/);
      if (sha && ref && !ref.endsWith("^{}")) refs.set(ref, sha);
    }
    for (const line of stdinLines) {
      const [, localSha, remoteRef] = line.split(" ");
      if (!remoteRef || /^0+$/.test(localSha || "")) continue;
      const targetSha = refs.get(remoteRef);
      if (remoteRef === `refs/heads/${branch}`) {
        if (!targetSha) {
          problems.push(`${required} 上还没有 ${branch} 分支：请先 git push ${required} ${branch}，再推送 ${remote}`);
        } else if (git(root, ["merge-base", "--is-ancestor", localSha, targetSha], { allowFail: true }).status !== 0) {
          problems.push(`待推送的 ${branch} 提交 ${localSha.slice(0, 7)} 尚未同步到 ${required}：请先 git push ${required} ${branch}，再推送 ${remote}`);
        }
      } else if (remoteRef.startsWith("refs/tags/")) {
        if (!targetSha) {
          problems.push(`${required} 上缺少 ${remoteRef}：请先推送该 Tag 到 ${required}，再推送 ${remote}`);
        } else if (targetSha !== localSha) {
          problems.push(`${required} 上的 ${remoteRef} 与本地不一致：先同步 ${required} 再推送 ${remote}`);
        }
      }
    }
  }
  const pushingMain = stdinLines.some((l) => l.split(" ")[2] === "refs/heads/main");
  for (const line of stdinLines) {
    const [, localSha, remoteRef] = line.split(" ");
    if (!remoteRef || !remoteRef.startsWith("refs/tags/v") || /^0+$/.test(localSha)) continue;
    const tag = remoteRef.slice("refs/tags/".length);
    const commit = git(root, ["rev-parse", `${localSha}^{commit}`], { allowFail: true }).stdout;
    if (!commit) {
      problems.push(`${tag}：无法解析 Tag 指向的提交`);
      continue;
    }
    const ver = git(root, ["show", `${commit}:${config.versionFile}`], { allowFail: true });
    if (ver.status !== 0) {
      problems.push(`${tag}：该提交里找不到 ${config.versionFile}`);
      continue;
    }
    const gitTag = /export\s+const\s+GIT_TAG\s*=\s*"([^"]+)"/.exec(ver.stdout)?.[1];
    const display = /export\s+const\s+DISPLAY_VERSION\s*=\s*"([^"]+)"/.exec(ver.stdout)?.[1];
    if (gitTag !== tag) problems.push(`${tag}：与 ${config.versionFile} 里的 GIT_TAG (${gitTag}) 不一致`);
    const log = git(root, ["show", `${commit}:${config.changelogPath ?? "CHANGELOG.md"}`], { allowFail: true });
    if (log.status !== 0 || !display || !hasVersionSection(log.stdout, display)) {
      problems.push(`${tag}：${config.changelogPath ?? "CHANGELOG.md"} 里没有 ${display ?? "该版本"} 的章节`);
    }
    if (!pushingMain) {
      const onMain = git(root, ["merge-base", "--is-ancestor", commit, `${remote}/main`], { allowFail: true });
      if (onMain.status !== 0) problems.push(`${tag}：指向的提交还不在 ${remote}/main 上，请先推送 main`);
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// 发版编排
// ---------------------------------------------------------------------------

export function parseReleaseArgs(argv) {
  const args = { mode: "same", set: null, date: null, build: null, dryRun: false, allowEmpty: false, skipVerify: false, noMirror: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (["--same", "--patch", "--minor", "--major"].includes(a)) args.mode = a.slice(2);
    else if (a === "--set") {
      args.mode = "set";
      args.set = argv[++i];
    } else if (a === "--date") args.date = argv[++i];
    else if (a === "--build") args.build = argv[++i];
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--allow-empty") args.allowEmpty = true;
    else if (a === "--skip-verify") args.skipVerify = true;
    else if (a === "--no-mirror") args.noMirror = true;
    else throw new Error(`未知参数：${a}`);
  }
  if (args.date !== null && !isValidDateStr(args.date)) throw new Error(`--date 需要合法的 YYYYMMDD：${args.date}`);
  if (args.build !== null && !BUILD_RE.test(args.build)) throw new Error(`--build 需要 YYYYMMDDvN：${args.build}`);
  return args;
}

function runShell(root, command, env = {}) {
  const res = spawnSync("sh", ["-c", command], { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });
  if (res.status !== 0) throw new Error(`命令失败（退出码 ${res.status}）：${command}`);
}

/**
 * config: { root, versionFile, bumpScript, verify:[], afterVerify:[], afterCommit:[], changelogPath, publicChangelog, mirrors:[], remote, branch }
 * log: 输出函数（测试时可替换）
 */
export async function runRelease(config, argv, log = console.log) {
  const root = config.root;
  const remote = config.remote ?? "origin";
  const branch = config.branch ?? "main";
  const changelogPath = config.changelogPath ?? "CHANGELOG.md";
  const args = parseReleaseArgs(argv);

  preflight(root, { remote, branch, prePushRemotes: config.prePushRemotes ?? [] });
  const current = readVersionTs(root, config.versionFile);
  const nextSemver = bumpSemver(current.version, args.mode, args.set);
  const date = args.date ?? beijingDate();

  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const tags = [...new Set([
      ...listAllTags(root, remote),
      ...(config.prePushRemotes ?? []).filter((r) => r && r !== remote).flatMap((r) => listAllTags(root, r)),
    ])];
    const build = args.build ?? nextBuildFor(tags, nextSemver, date);
    const meta = deriveMeta(nextSemver, build);
    if (tags.includes(meta.gitTag)) throw new Error(`Tag ${meta.gitTag} 已存在`);
    const fragments = collectFragments(root);

    log(`[release] 当前 ${current.version} (${current.build}) → 目标 ${meta.display}  Tag: ${meta.gitTag}  日期: ${date}（北京时间）`);
    log(`[release] 待归档更新碎片 ${fragments.length} 条${fragments.length ? "" : "（需 --allow-empty）"}`);
    if (!fragments.length && !args.allowEmpty) {
      throw new Error("没有待发版的更新碎片。先在 .changes/unreleased/ 写碎片，或加 --allow-empty 只推进构建号");
    }
    if (args.dryRun) {
      log("[release] --dry-run：前置检查通过，未改动任何文件");
      return { dryRun: true, ...meta };
    }

    const preSha = git(root, ["rev-parse", "HEAD"]).stdout;
    const rollback = () => {
      git(root, ["tag", "-d", meta.gitTag], { allowFail: true });
      git(root, ["reset", "--hard", preSha]);
    };
    try {
      const flag = args.mode === "set" ? `--set ${args.set}` : `--${args.mode}`;
      runShell(root, `node ${config.bumpScript} ${flag} --date ${date} --build ${build}`);
      archiveFragments({
        root,
        fragments,
        display: meta.display,
        dateISO: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`,
        changelogPath,
        publicChangelog: config.publicChangelog ?? null,
        allowEmpty: args.allowEmpty,
      });
      if (!args.skipVerify) {
        // 发版门禁强制要求本机私有词表，避免词表缺失时私有域名泄露被静默放行。
        const verifyEnv = { ARCH_REQUIRE_PRIVATE_TERMS: "1" };
        for (const cmd of config.verify ?? []) runShell(root, cmd, verifyEnv);
        for (const cmd of config.afterVerify ?? []) runShell(root, cmd, verifyEnv);
      }
      const env = { ...process.env, RELEASE_IN_PROGRESS: "1" };
      const gitEnv = (args2) => spawnSync("git", args2, { cwd: root, encoding: "utf8", env });
      let r = gitEnv(["add", "-u"]);
      if (r.status !== 0) throw new Error(`git add -u 失败：${r.stderr}`);
      const extra = [changelogPath, config.publicChangelog?.path].filter((p) => p && existsSync(join(root, p)));
      r = gitEnv(["add", ...extra]);
      if (r.status !== 0) throw new Error(`git add 更新日志失败：${r.stderr}`);
      r = gitEnv(["commit", "-m", `release: v${meta.version} (${meta.build})`]);
      if (r.status !== 0) throw new Error(`git commit 失败：${r.stderr || r.stdout}`);
      if (!args.skipVerify && config.afterCommit?.length) {
        const releaseSha = git(root, ["rev-parse", "HEAD"]).stdout;
        for (const cmd of config.afterCommit) runShell(root, cmd, { ARCH_REQUIRE_PRIVATE_TERMS: "1" });
        if (git(root, ["rev-parse", "HEAD"]).stdout !== releaseSha || git(root, ["status", "--porcelain"]).stdout) {
          throw new Error("发版校验后提交或工作树发生变化");
        }
      }
      r = gitEnv(["tag", "-a", meta.gitTag, "-m", `Release ${meta.display}`]);
      if (r.status !== 0) throw new Error(`git tag 失败：${r.stderr}`);
    } catch (err) {
      rollback();
      throw new Error(`发版中途失败，已回滚到 ${preSha.slice(0, 7)}：${err.message}`);
    }

    if (typeof config.beforePush === "function") config.beforePush(meta, attempt); // 仅供测试注入并发场景
    for (const pre of config.prePushRemotes ?? []) {
      if (!pre || pre === remote) continue;
      const prePush = git(root, ["push", pre, branch, `refs/tags/${meta.gitTag}`], { allowFail: true });
      if (prePush.status !== 0) {
        throw new Error(
          `推送前置远端 ${pre} 失败，已中止（未推 ${remote}）：${prePush.stderr}\n修复后手动执行：git push ${pre} ${branch} refs/tags/${meta.gitTag}`,
        );
      }
      log(`[release] 已推送 ${meta.gitTag} 到 ${pre}`);
    }
    const push = git(root, ["push", "--atomic", remote, branch, `refs/tags/${meta.gitTag}`], { allowFail: true });
    if (push.status !== 0) {
      if (!args.build && remoteHasTag(root, meta.gitTag, remote)) {
        log(`[release] ${meta.gitTag} 刚被另一台机器抢先使用，回滚后重新计算构建号（第 ${attempt}/${maxAttempts} 次）`);
        git(root, ["tag", "-d", meta.gitTag], { allowFail: true });
        git(root, ["reset", "--hard", preSha]);
        continue;
      }
      throw new Error(
        `推送失败，本地的发版提交和 Tag 已保留。网络恢复后手动执行：git push --atomic ${remote} ${branch} refs/tags/${meta.gitTag}\n${push.stderr}`,
      );
    }
    log(`[release] 已推送 ${meta.gitTag} 到 ${remote}`);
    if (!args.noMirror) {
      for (const mirror of config.mirrors ?? []) {
        if ((config.prePushRemotes ?? []).includes(mirror)) continue;
        const m = git(root, ["push", mirror, branch, `refs/tags/${meta.gitTag}`], { allowFail: true });
        log(m.status === 0 ? `[release] 已同步镜像 ${mirror}` : `[release] 镜像 ${mirror} 同步失败（不影响上线，稍后手动推送）：${m.stderr.split("\n")[0]}`);
      }
    }
    return { dryRun: false, ...meta };
  }
  throw new Error(`连续 ${maxAttempts} 次构建号撞号，请稍后重试`);
}

export function writeFragment(root, { type, slug, body }, now = new Date()) {
  if (!CHANGE_TYPES.includes(type)) throw new Error(`type 必须是 ${CHANGE_TYPES.join(" / ")}`);
  const dir = join(root, ".changes/unreleased");
  mkdirSync(dir, { recursive: true });
  const safe = slug.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-").replace(/^-+|-+$/g, "") || "change";
  const file = join(dir, `${beijingStamp(now)}-${safe}.md`);
  writeFileSync(file, `---\ntype: ${type}\n---\n${body.trim()}\n`);
  return file;
}
