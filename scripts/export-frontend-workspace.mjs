// 独立交互层拆仓导出脚本：
// 验证并导出可独立部署与独立建仓的前端工作区（apps/portal + apps/admin + packages/ui + packages/contracts + sdks/js + sdks/react，含 @band-auth/js 与 @band-auth/react），
// 不携带任何后端核心代码（packages/auth、packages/governance、apps/idp 等），并生成纯净的前端 tsconfig.base.json。
//
// 用法：
//   node scripts/export-frontend-workspace.mjs --dry-run
//   node scripts/export-frontend-workspace.mjs --out /tmp/idp-ui-workspace [--force]
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, parse, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = realpathSync(dirname(dirname(fileURLToPath(import.meta.url))));
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const forceOverwrite = args.includes("--force");
const outIdx = args.indexOf("--out");
const rawOutArg = outIdx >= 0 ? args[outIdx + 1] : undefined;
if (outIdx >= 0 && (!rawOutArg || rawOutArg.startsWith("--"))) {
  console.error("[export-ui] FAIL — --out 参数必须指定有效目标目录路径");
  process.exit(1);
}
const outDir = rawOutArg ? resolve(rawOutArg) : null;

const EXPORT_WORKSPACES = [
  "packages/contracts",
  "packages/ui",
  "sdks/js",
  "sdks/react",
  "apps/portal",
  "apps/admin",
];

const ALLOWED_WORKSPACE_DEPS = new Set([
  "@idp/contracts",
  "@idp/ui",
  "@idp/portal",
  "@idp/admin",
  "@band-auth/js",
  "@band-auth/react",
]);

const errors = [];
for (const ws of EXPORT_WORKSPACES) {
  const pkgPath = join(repoRoot, ws, "package.json");
  if (!existsSync(pkgPath)) {
    errors.push(`missing ${ws}/package.json`);
    continue;
  }
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  for (const sec of ["dependencies", "devDependencies", "peerDependencies"]) {
    for (const [dep, ver] of Object.entries(pkg[sec] ?? {})) {
      if (String(ver).startsWith("workspace:") && !ALLOWED_WORKSPACE_DEPS.has(dep)) {
        errors.push(`${ws} depends on non-frontend workspace package ${dep}`);
      }
    }
  }
}

if (errors.length > 0) {
  console.error("[export-ui] FAIL — 交互层工作区存在后端耦合：");
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

const standalonePkg = {
  name: "idp-ui-workspace",
  version: "0.1.0",
  private: true,
  packageManager: "pnpm@10.15.0",
  description:
    "Standalone Identity Platform UI workspace (portal + admin + shared ui/contracts + @band-auth/js & @band-auth/react)",
  scripts: {
    typecheck: "corepack pnpm@10.15.0 -r typecheck",
    build: "corepack pnpm@10.15.0 -r --if-present build",
    "dev:portal": "corepack pnpm@10.15.0 --filter @idp/portal dev",
    "dev:admin": "corepack pnpm@10.15.0 --filter @idp/admin dev",
  },
  devDependencies: {
    "@types/node": "^22.0.0",
    typescript: "^5.7.3",
  },
  engines: {
    node: ">=22.18",
  },
};

const standaloneTsconfig = {
  compilerOptions: {
    target: "ES2022",
    module: "ESNext",
    moduleResolution: "Bundler",
    lib: ["ES2022"],
    strict: true,
    noUnusedLocals: true,
    noUnusedParameters: true,
    noEmit: true,
    allowImportingTsExtensions: true,
    skipLibCheck: true,
    esModuleInterop: true,
    allowSyntheticDefaultImports: true,
    resolveJsonModule: true,
    isolatedModules: true,
    paths: {
      "@idp/contracts": ["./packages/contracts/src/index.ts"],
      "@idp/ui": ["./packages/ui/src/index.ts"],
      "@band-auth/js": ["./sdks/js/src/index.ts"],
      "@band-auth/react": ["./sdks/react/src/index.ts"],
      "@band-auth/react/admin": ["./sdks/react/src/admin/index.ts"],
      "@band-auth/react/styles.css": ["./sdks/react/src/styles/band-auth.css"],
    },
  },
};

const standaloneWorkspaceYaml = `packages:\n  - "apps/*"\n  - "packages/*"\n  - "sdks/*"\n`;

if (dryRun || !outDir) {
  console.log("[export-ui] OK — 独立前端拆仓校验通过（零后端依赖）");
  console.log(`[export-ui] 包含工作区：${EXPORT_WORKSPACES.join(", ")}`);
  if (!dryRun && !outDir) {
    console.log("[export-ui] 提示：传入 --out <dir> 可导出完整独立前端仓库目录。");
  }
  process.exit(0);
}

function assertSafeExportDir(targetDir) {
  const normalizedTarget = existsSync(targetDir) ? realpathSync(targetDir) : resolve(targetDir);
  const rootFs = parse(normalizedTarget).root;
  const userHome = existsSync(homedir()) ? realpathSync(homedir()) : resolve(homedir());

  if (normalizedTarget === rootFs || normalizedTarget === userHome) {
    console.error(`[export-ui] FAIL — 禁止将系统根目录或用户主目录作为导出目标: ${normalizedTarget}`);
    process.exit(1);
  }
  if (
    normalizedTarget === repoRoot ||
    normalizedTarget.startsWith(`${repoRoot}${sep}`) ||
    repoRoot.startsWith(`${normalizedTarget}${sep}`)
  ) {
    console.error(`[export-ui] FAIL — 导出目录不得为当前仓库自身、子目录或父目录: ${normalizedTarget}`);
    process.exit(1);
  }
}

assertSafeExportDir(outDir);

if (existsSync(outDir)) {
  const existingEntries = readdirSync(outDir);
  if (existingEntries.length > 0 && !forceOverwrite) {
    console.error(`[export-ui] FAIL — 目标目录非空 (${outDir})，请更换空目录或显式附加 --force 覆盖`);
    process.exit(1);
  }
  rmSync(outDir, { recursive: true, force: true });
}
mkdirSync(outDir, { recursive: true });

function shouldCopyEntry(srcPath) {
  if (srcPath.includes("/node_modules") || srcPath.includes("/dist") || srcPath.includes("/.wrangler")) {
    return false;
  }
  const name = basename(srcPath);
  if (name === ".DS_Store" || name.startsWith(".smbdelete")) return false;
  if (name === ".dev.vars" || (name.startsWith(".dev.vars.") && name !== ".dev.vars.example")) {
    return false;
  }
  if (name === ".env" || (name.startsWith(".env.") && name !== ".env.example")) {
    return false;
  }
  return true;
}

for (const ws of EXPORT_WORKSPACES) {
  const src = join(repoRoot, ws);
  const dst = join(outDir, ws);
  mkdirSync(dirname(dst), { recursive: true });
  cpSync(src, dst, {
    recursive: true,
    filter: shouldCopyEntry,
  });
}

writeFileSync(
  join(outDir, "tsconfig.base.json"),
  `${JSON.stringify(standaloneTsconfig, null, 2)}\n`,
  "utf8",
);
writeFileSync(join(outDir, "package.json"), `${JSON.stringify(standalonePkg, null, 2)}\n`, "utf8");
writeFileSync(join(outDir, "pnpm-workspace.yaml"), standaloneWorkspaceYaml, "utf8");
writeFileSync(
  join(outDir, ".env.example"),
  [
    "VITE_APP_NAME=",
    "VITE_AUTH_API_ORIGIN=https://auth.example.com",
    "VITE_PORTAL_ORIGIN=https://portal.example.com",
    "VITE_ADMIN_UI_ORIGIN=https://admin.example.com",
    "VITE_UI_LOGIN_PATH=/login",
    "VITE_UI_SIGN_UP_PATH=/sign-up",
    "VITE_UI_CONSENT_PATH=/consent",
    "VITE_UI_SELECT_ACCOUNT_PATH=/select-account",
    "VITE_UI_FORGOT_PASSWORD_PATH=/forgot-password",
    "VITE_UI_RESET_PASSWORD_PATH=/reset-password",
    "VITE_UI_VERIFY_EMAIL_PATH=/verify-email",
    "VITE_UI_ACCOUNT_PATH=/account",
    "VITE_ADMIN_BASE=/",
    "",
  ].join("\n"),
  "utf8",
);

console.log(`[export-ui] OK — 已导出独立前端工作区至 ${outDir}`);
