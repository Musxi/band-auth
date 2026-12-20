// @band-auth/* SDK 统一发版打包脚本：
// - --version <semver>  校验版本与全仓基线版本一致性（严禁单独改写 sdks/*/package.json）
// - --dry-run           仅校验包配置并输出预览摘要（不写盘、不打包、不发布）
// - --skip-build        跳过打包前的默认 pnpm build + check-sdk.mjs 预检（用于刚完成 build 的流水线）
// - 默认（无参数）      先执行 pnpm build 与 check-sdk.mjs，再重建 dist-sdk/、打包 9 个 .tgz 并核验 tarball 内容
// - --publish           按依赖拓扑顺序执行 pnpm publish --access public --no-git-checks
// - --tag <distTag>     可选发布 dist-tag（如 next / beta）
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const distSdkDir = join(repoRoot, "dist-sdk");

// 严格按依赖拓扑顺序排列：底层客户端 -> 核心包 -> 上层框架与 UI
const RELEASE_ORDER = [
  "oidc-client",
  "js",
  "server",
  "react",
  "web",
  "astro",
  "hono",
  "pages",
  "next",
];

// 严格限制为标准 npm SemVer（X.Y.Z[-prerelease]），拒绝 +build 元数据
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function parseArgs(argv) {
  let version = null;
  let dryRun = false;
  let publish = false;
  let skipBuild = false;
  let tag = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--publish") {
      publish = true;
    } else if (arg === "--skip-build") {
      skipBuild = true;
    } else if (arg === "--version") {
      version = argv[i + 1] ?? null;
      i += 1;
    } else if (arg.startsWith("--version=")) {
      version = arg.slice("--version=".length);
    } else if (arg === "--tag") {
      tag = argv[i + 1] ?? null;
      i += 1;
    } else if (arg.startsWith("--tag=")) {
      tag = arg.slice("--tag=".length);
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "用法: node scripts/release-sdk.mjs [--version <semver>] [--dry-run] [--skip-build] [--publish] [--tag <distTag>]",
      );
      process.exit(0);
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }

  if (version !== null && !SEMVER_RE.test(version)) {
    throw new Error(`非法 semver 版本号: ${version}`);
  }
  return { version, dryRun, publish, skipBuild, tag };
}

function readSdkPackages() {
  return RELEASE_ORDER.map((dir) => {
    const pkgDir = join(repoRoot, "sdks", dir);
    const pkgJsonPath = join(pkgDir, "package.json");
    if (!existsSync(pkgJsonPath)) {
      throw new Error(`缺少 ${pkgJsonPath}`);
    }
    const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
    return { dir, pkgDir, pkgJsonPath, pkg };
  });
}

function expectedTarballName(pkgName, version) {
  const safeName = pkgName.replace(/^@/u, "").replace(/\//gu, "-");
  return `${safeName}-${version}.tgz`;
}

function runPnpm(args, cwd, inheritIo = false) {
  return execFileSync("corepack", ["pnpm@10.15.0", ...args], {
    cwd,
    encoding: "utf8",
    stdio: inheritIo ? "inherit" : ["ignore", "pipe", "pipe"],
  });
}

function collectExportTargets(value, out = []) {
  if (typeof value === "string") {
    out.push(value);
    return out;
  }
  if (value && typeof value === "object") {
    for (const val of Object.values(value)) {
      collectExportTargets(val, out);
    }
  }
  return out;
}

function verifyTarballContents(tgzPath, pkg) {
  const pkgName = pkg.name;
  const tarOutput = execFileSync("tar", ["-tzf", tgzPath], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const tarEntries = new Set(
    tarOutput
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/^\.\//u, ""))
      .filter(Boolean),
  );
  if (!tarEntries.has("package/package.json")) {
    throw new Error(`${pkgName} tarball 缺少 package/package.json`);
  }

  const packedPkgRaw = execFileSync(
    "tar",
    ["-xOf", tgzPath, "package/package.json"],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  if (packedPkgRaw.includes('"workspace:')) {
    throw new Error(`${pkgName} tarball 内 package.json 残留 "workspace:" 引用`);
  }
  const packedPkg = JSON.parse(packedPkgRaw);
  for (const key of ["name", "version", "buildVersion"]) {
    if (packedPkg[key] !== pkg[key]) throw new Error(`${pkgName}: packed ${key} mismatch`);
  }
  if (pkgName === "@band-auth/react" && packedPkg.dependencies?.["@band-auth/js"] !== pkg.version) {
    throw new Error("React SDK must pin the matching JS SDK version");
  }
  for (const sec of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    for (const [dep, ver] of Object.entries(packedPkg[sec] ?? {})) {
      if (String(ver).includes("workspace:")) {
        throw new Error(
          `${pkgName} tarball 内 ${sec}.${dep} 残留 workspace 协议: ${String(ver)}`,
        );
      }
    }
  }

  const exportTargets = collectExportTargets(packedPkg.exports);
  for (const target of exportTargets) {
    const normalized = `package/${target.replace(/^\.\//u, "")}`;
    if (!tarEntries.has(normalized)) {
      throw new Error(
        `${pkgName} tarball 缺失 exports 目标文件: ${normalized}`,
      );
    }
  }
}

function validateMetadata(packages) {
  const errors = [];
  for (const { dir, pkg } of packages) {
    if (!pkg.name?.startsWith("@band-auth/")) {
      errors.push(`sdks/${dir}: name 必须以 @band-auth/ 开头`);
    }
    if (pkg.type !== "module") {
      errors.push(`${pkg.name}: type 必须为 "module"`);
    }
    if (!pkg.exports || typeof pkg.exports !== "object") {
      errors.push(`${pkg.name}: 缺少 exports 配置`);
    }
    if (pkg.license !== "MIT") {
      errors.push(`${pkg.name}: license 必须为 "MIT"`);
    }
    if (!Array.isArray(pkg.files) || pkg.files.length === 0) {
      errors.push(`${pkg.name}: files 列表不能为空`);
    }
    if (pkg.publishConfig?.access !== "public") {
      errors.push(`${pkg.name}: publishConfig.access 必须为 "public"`);
    }
    if (!pkg.repository?.url || !pkg.repository?.directory) {
      errors.push(`${pkg.name}: 缺少完整的 repository.{url,directory} 配置`);
    }
  }
  if (errors.length > 0) {
    throw new Error(`SDK 配置校验失败:\n- ${errors.join("\n- ")}`);
  }
}

function buildChangelog(packages, targetVersion) {
  const today = new Date().toISOString().slice(0, 10);
  const lines = [
    `# @band-auth/* SDK 发布清单 (${today})`,
    "",
    targetVersion
      ? `目标统一版本：\`${targetVersion}\``
      : "使用各包当前声明版本号打包：",
    "",
    "| 包名 | 版本 | 产物 Tarball | 描述 |",
    "|---|---|---|---|",
    ...packages.map(({ pkg }) => {
      const ver = targetVersion ?? pkg.version;
      return `| \`${pkg.name}\` | \`${ver}\` | \`${expectedTarballName(pkg.name, ver)}\` | ${pkg.description ?? ""} |`;
    }),
    "",
    "## 发版顺序",
    "",
    packages.map(({ pkg }, idx) => `${idx + 1}. \`${pkg.name}\``).join("\n"),
    "",
  ];
  return lines.join("\n");
}

function readBaselineVersion() {
  const rootPkgPath = join(repoRoot, "package.json");
  const versionTsPath = join(repoRoot, "packages/contracts/src/version.ts");
  const rootVersion = existsSync(rootPkgPath)
    ? JSON.parse(readFileSync(rootPkgPath, "utf8")).version
    : null;
  const versionTsRaw = existsSync(versionTsPath)
    ? readFileSync(versionTsPath, "utf8")
    : "";
  const appVersionMatch = /export const APP_VERSION = "([^"]+)";/.exec(versionTsRaw);
  const appVersion = appVersionMatch ? appVersionMatch[1] : null;
  const rootFilePath = join(repoRoot, "VERSION");
  const rootFileVersion = existsSync(rootFilePath)
    ? readFileSync(rootFilePath, "utf8").trim()
    : null;

  const baseline = rootFileVersion || appVersion || rootVersion;
  if (!baseline || !SEMVER_RE.test(baseline)) {
    throw new Error("无法读取合法的全仓统一基线版本号，请先检查 packages/contracts/src/version.ts 与 package.json");
  }
  if (rootVersion && appVersion && rootVersion !== appVersion) {
    throw new Error(
      `package.json (${rootVersion}) 与 packages/contracts/src/version.ts (${appVersion}) 不一致，请先运行 node scripts/bump-version.mjs --check`,
    );
  }
  return baseline;
}

function main() {
  const { version, dryRun, publish, skipBuild, tag } = parseArgs(
    process.argv.slice(2),
  );
  const baselineVersion = readBaselineVersion();
  const { buildVersion } = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
  if (version && version !== baselineVersion) {
    console.error(
      `[release-sdk] 错误：传入的 --version ${version} 与全仓统一基线版本 (${baselineVersion}) 不一致。严禁单独改写 sdks/*/package.json 破坏 19 个工作区版本号一致性，请改用: node scripts/bump-version.mjs --set ${version}`,
    );
    process.exit(1);
  }

  const packages = readSdkPackages();
  validateMetadata(packages);

  for (const item of packages) {
    if (!buildVersion || item.pkg.buildVersion !== buildVersion) {
      throw new Error(`${item.pkg.name}: buildVersion mismatch`);
    }
    if (item.pkg.version !== baselineVersion) {
      console.error(
        `[release-sdk] 错误：${item.pkg.name} 当前版本 (${item.pkg.version}) 与全仓基线 (${baselineVersion}) 不一致，请先运行: node scripts/bump-version.mjs --check`,
      );
      process.exit(1);
    }
  }

  if (dryRun) {
    console.log("[release-sdk] DRY-RUN 预览摘要（未修改版本、未写入 dist-sdk/、未执行发布）：");
    for (const { dir, pkg } of packages) {
      const effectiveVersion = version ?? pkg.version;
      console.log(
        `  - ${pkg.name}@${effectiveVersion} (sdks/${dir}) -> ${expectedTarballName(pkg.name, effectiveVersion)}`,
      );
    }
    console.log("[release-sdk] DRY-RUN 校验通过");
    return;
  }

  if (!skipBuild) {
    console.log("[release-sdk] 打包前执行全量构建 (corepack pnpm@10.15.0 build)...");
    runPnpm(["build"], repoRoot, true);
    console.log("[release-sdk] 打包前执行 SDK 契约与产物体积校验 (scripts/check-sdk.mjs)...");
    execFileSync(process.execPath, [join(repoRoot, "scripts/check-sdk.mjs")], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: "inherit",
    });
  } else {
    console.log("[release-sdk] 已指定 --skip-build，跳过预构建与 check-sdk.mjs");
  }

  // 默认打包全部 9 个 .tgz 到 dist-sdk/ 并生成 CHANGELOG.md
  rmSync(distSdkDir, { recursive: true, force: true });
  mkdirSync(distSdkDir, { recursive: true });

  const gitSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim();
  const manifest = { gitSha, version: baselineVersion, buildVersion, packages: {} };
  for (const { pkgDir, pkg } of packages) {
    console.log(`[release-sdk] 打包 ${pkg.name}@${pkg.version}...`);
    runPnpm(["pack", "--pack-destination", distSdkDir], pkgDir);
    const tgzPath = join(distSdkDir, expectedTarballName(pkg.name, pkg.version));
    if (!existsSync(tgzPath)) {
      throw new Error(`打包后未找到期望文件: ${tgzPath}`);
    }
    verifyTarballContents(tgzPath, pkg);
    const bytes = readFileSync(tgzPath);
    manifest.packages[pkg.name] = {
      filename: expectedTarballName(pkg.name, pkg.version),
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
    console.log(`[release-sdk] tarball 内容核验通过: ${expectedTarballName(pkg.name, pkg.version)}`);
  }

  writeFileSync(join(distSdkDir, "sdk-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  const changelogPath = join(distSdkDir, "CHANGELOG.md");
  writeFileSync(changelogPath, buildChangelog(packages, version), "utf8");
  console.log(
    `[release-sdk] 已生成 ${packages.length} 个 .tgz 与 CHANGELOG.md -> dist-sdk/`,
  );

  if (publish) {
    for (const { pkgDir, pkg } of packages) {
      const publishArgs = ["publish", "--access", "public", "--no-git-checks"];
      if (tag) publishArgs.push("--tag", tag);
      console.log(`[release-sdk] 发布 ${pkg.name}@${pkg.version}...`);
      runPnpm(publishArgs, pkgDir);
    }
    console.log("[release-sdk] 全部 9 个 @band-auth/* 包发布完成");
  }
}

main();
