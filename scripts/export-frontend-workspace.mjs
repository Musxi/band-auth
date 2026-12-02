// 独立交互层拆仓导出脚本：
// 验证并导出可独立部署与独立建仓的前端工作区（apps/portal + apps/admin + packages/ui + packages/contracts），
// 不携带任何后端核心代码（packages/auth、packages/governance、apps/idp 等），并生成纯净的前端 tsconfig.base.json。
//
// 用法：
//   node scripts/export-frontend-workspace.mjs --dry-run
//   node scripts/export-frontend-workspace.mjs --out /tmp/idp-ui-workspace
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const outIdx = args.indexOf("--out");
const outDir = outIdx >= 0 && args[outIdx + 1] ? resolve(args[outIdx + 1]) : null;

const EXPORT_WORKSPACES = [
  "packages/contracts",
  "packages/ui",
  "apps/portal",
  "apps/admin",
];

const ALLOWED_WORKSPACE_DEPS = new Set(["@idp/contracts", "@idp/ui", "@idp/portal", "@idp/admin"]);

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
  description: "Standalone Identity Platform UI workspace (portal + admin + shared ui & contracts)",
  scripts: {
    typecheck: "pnpm -r typecheck",
    build: "pnpm -r --if-present build",
    "dev:portal": "pnpm --filter @idp/portal dev",
    "dev:admin": "pnpm --filter @idp/admin dev",
  },
  devDependencies: {
    typescript: "^5.7.3",
  },
  engines: {
    node: ">=22.18",
  },
};

const standaloneTsconfig = {
  compilerOptions: {
    target: "ES2023",
    module: "ESNext",
    moduleResolution: "Bundler",
    lib: ["ES2023"],
    strict: true,
    noUnusedLocals: true,
    noUnusedParameters: true,
    noUncheckedIndexedAccess: true,
    noFallthroughCasesInSwitch: true,
    exactOptionalPropertyTypes: false,
    skipLibCheck: true,
    isolatedModules: true,
    verbatimModuleSyntax: true,
    resolveJsonModule: true,
    noEmit: true,
    baseUrl: ".",
    paths: {
      "@idp/contracts": ["./packages/contracts/src/index.ts"],
      "@idp/ui": ["./packages/ui/src/index.ts"],
    },
  },
};

const standaloneWorkspaceYaml = `packages:\n  - "apps/*"\n  - "packages/*"\n`;

if (dryRun || !outDir) {
  console.log("[export-ui] OK — 独立前端拆仓校验通过（零后端依赖）");
  console.log(`[export-ui] 包含工作区：${EXPORT_WORKSPACES.join(", ")}`);
  if (!dryRun && !outDir) {
    console.log("[export-ui] 提示：传入 --out <dir> 可导出完整独立前端仓库目录。");
  }
  process.exit(0);
}

if (existsSync(outDir)) {
  rmSync(outDir, { recursive: true, force: true });
}
mkdirSync(outDir, { recursive: true });

for (const ws of EXPORT_WORKSPACES) {
  const src = join(repoRoot, ws);
  const dst = join(outDir, ws);
  mkdirSync(dirname(dst), { recursive: true });
  cpSync(src, dst, {
    recursive: true,
    filter: (p) => !p.includes("/node_modules") && !p.includes("/dist"),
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
