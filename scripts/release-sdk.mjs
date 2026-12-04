// @band-auth/* SDK 统一发版打包脚本：
// - --version <semver>  校验并统一更新 sdks/*/package.json 版本号
// - --dry-run           仅校验包配置并输出预览摘要（不写盘、不打包、不发布）
// - 默认（无参数）      清理重建 dist-sdk/，打包全部 8 个 .tgz 并生成 dist-sdk/CHANGELOG.md
// - --publish           按依赖拓扑顺序执行 pnpm publish --access public --no-git-checks
// - --tag <distTag>     可选发布 dist-tag（如 next / beta）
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
  "astro",
  "hono",
  "pages",
  "next",
];

const SEMVER_RE =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function parseArgs(argv) {
  let version = null;
  let dryRun = false;
  let publish = false;
  let tag = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--publish") {
      publish = true;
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
        "用法: node scripts/release-sdk.mjs [--version <semver>] [--dry-run] [--publish] [--tag <distTag>]",
      );
      process.exit(0);
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }

  if (version !== null && !SEMVER_RE.test(version)) {
    throw new Error(`非法 semver 版本号: ${version}`);
  }
  return { version, dryRun, publish, tag };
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

function runPnpm(args, cwd) {
  return execFileSync("corepack", ["pnpm@10.15.0", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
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

function main() {
  const { version, dryRun, publish, tag } = parseArgs(process.argv.slice(2));
  const packages = readSdkPackages();
  validateMetadata(packages);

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

  if (version) {
    for (const item of packages) {
      item.pkg.version = version;
      writeFileSync(
        item.pkgJsonPath,
        `${JSON.stringify(item.pkg, null, 2)}\n`,
        "utf8",
      );
      console.log(`[release-sdk] 已更新 ${item.pkg.name} -> ${version}`);
    }
  }

  // 默认打包全部 8 个 .tgz 到 dist-sdk/ 并生成 CHANGELOG.md
  rmSync(distSdkDir, { recursive: true, force: true });
  mkdirSync(distSdkDir, { recursive: true });

  for (const { pkgDir, pkg } of packages) {
    console.log(`[release-sdk] 打包 ${pkg.name}@${pkg.version}...`);
    runPnpm(["pack", "--pack-destination", distSdkDir], pkgDir);
    const tgzPath = join(distSdkDir, expectedTarballName(pkg.name, pkg.version));
    if (!existsSync(tgzPath)) {
      throw new Error(`打包后未找到期望文件: ${tgzPath}`);
    }
  }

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
    console.log("[release-sdk] 全部 8 个 @band-auth/* 包发布完成");
  }
}

main();
