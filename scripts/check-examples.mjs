// 全量示例工程（examples/*）TypeScript strict 类型与配置门禁：
// 1. 校验每个示例均存在合法 tsconfig.json（strict + noEmit）与 package.json#scripts.typecheck；
// 2. 为仓内未独立 pnpm install 的示例生成临时扩展配置并调用 tsc --noEmit 全量校验，结束后自动清理。
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const examplesDir = join(repoRoot, "examples");
const tscBin = join(repoRoot, "node_modules", "typescript", "bin", "tsc");

const HONO_TYPE_STUB = `declare module "hono" {
  export interface Context<E extends { Bindings?: object; Variables?: object } = {}> {
    env: E["Bindings"] extends object ? E["Bindings"] : Record<string, unknown>;
    req: {
      raw: Request;
      url: string;
      header(name: string): string | undefined;
      json<T = unknown>(): Promise<T>;
      text(): Promise<string>;
    };
    get<K extends keyof E["Variables"]>(key: K): E["Variables"][K];
    get(key: string): unknown;
    set<K extends keyof E["Variables"]>(key: K, value: E["Variables"][K]): void;
    set(key: string, value: unknown): void;
    header(name: string, value: string, options?: { append?: boolean }): void;
    json(data: unknown, status?: number): Response;
    res?: Response;
  }
  export type Next = () => Promise<void>;
  export type MiddlewareHandler<E extends { Bindings?: object; Variables?: object } = {}> = (
    c: Context<E>,
    next: Next,
  ) => Promise<Response | void> | Response | void;
  export type Handler<E extends { Bindings?: object; Variables?: object } = {}> = (
    c: Context<E>,
  ) => Promise<Response> | Response;
  export class Hono<E extends { Bindings?: object; Variables?: object } = {}> {
    all(path: string, handler: Handler<E>): this;
    get(path: string, handler: Handler<E>): this;
    post(path: string, handler: Handler<E>): this;
    use(path: string, handler: MiddlewareHandler<E>): this;
  }
}
`;

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function buildWorkspacePaths(honoStubPath) {
  const candidates = {
    "@band-auth/oidc-client": ["./sdks/oidc-client/src/index.d.ts"],
    "@band-auth/js": ["./sdks/js/dist/index.d.ts"],
    "@band-auth/js/auth": ["./sdks/js/dist/auth/index.d.ts"],
    "@band-auth/js/theme": ["./sdks/js/dist/theme/index.d.ts"],
    "@band-auth/web": ["./sdks/web/dist/index.d.ts"],
    "@band-auth/server": ["./sdks/server/dist/index.d.ts"],
    "@band-auth/astro": ["./sdks/astro/dist/index.d.ts"],
    "@band-auth/hono": ["./sdks/hono/dist/index.d.ts"],
    "@band-auth/next": ["./sdks/next/dist/index.d.ts"],
    "@band-auth/pages": ["./sdks/pages/dist/index.d.ts"],
    "@band-auth/react": ["./sdks/react/dist/index.d.ts"],
    "@band-auth/react/*": ["./sdks/react/dist/*"],
    react: ["./sdks/react/node_modules/@types/react/index.d.ts"],
    "react/jsx-runtime": ["./sdks/react/node_modules/@types/react/jsx-runtime.d.ts"],
    "react/jsx-dev-runtime": ["./sdks/react/node_modules/@types/react/jsx-dev-runtime.d.ts"],
    "react-dom": ["./sdks/react/node_modules/@types/react-dom/index.d.ts"],
    "react-dom/*": ["./sdks/react/node_modules/@types/react-dom/*"],
    "@vitejs/plugin-react": [
      "./sdks/react/node_modules/@vitejs/plugin-react/dist/index.d.ts",
      "./apps/admin/node_modules/@vitejs/plugin-react/dist/index.d.ts",
      "./apps/portal/node_modules/@vitejs/plugin-react/dist/index.d.ts",
    ],
    vite: [
      "./sdks/react/node_modules/vite/dist/node/index.d.ts",
      "./apps/admin/node_modules/vite/dist/node/index.d.ts",
    ],
    "vite/client": [
      "./sdks/react/node_modules/vite/client.d.ts",
      "./apps/admin/node_modules/vite/client.d.ts",
    ],
  };
  const paths = {};
  for (const [pkg, targets] of Object.entries(candidates)) {
    const existing = targets.filter((t) => existsSync(join(repoRoot, t.replace(/\/\*$/u, ""))));
    if (existing.length > 0) paths[pkg] = existing;
  }
  if (honoStubPath) paths.hono = [honoStubPath];
  return paths;
}

function validateExampleConfig(exampleDir, name) {
  const tsconfigPath = join(exampleDir, "tsconfig.json");
  const pkgPath = join(exampleDir, "package.json");
  if (!existsSync(tsconfigPath)) throw new Error(`${name}: 缺少 tsconfig.json`);
  if (!existsSync(pkgPath)) throw new Error(`${name}: 缺少 package.json`);

  const tsconfig = readJson(tsconfigPath);
  const opts = tsconfig.compilerOptions ?? {};
  if (opts.strict !== true || opts.noEmit !== true) {
    throw new Error(`${name}: tsconfig.json 必须启用 strict: true 与 noEmit: true`);
  }

  const pkg = readJson(pkgPath);
  const typecheckCmd = pkg.scripts?.typecheck;
  if (typeof typecheckCmd !== "string" || !typecheckCmd.includes("tsc")) {
    throw new Error(`${name}: package.json#scripts.typecheck 缺失或未调用 tsc`);
  }
  return { tsconfigPath, tsconfig };
}

function checkExample(name, tempRoot, honoStubPath, forceOffline = false) {
  const exampleDir = join(examplesDir, name);
  const { tsconfigPath, tsconfig } = validateExampleConfig(exampleDir, name);
  const hasLocalDeps = !forceOffline && existsSync(join(exampleDir, "node_modules"));

  let targetTsconfig = tsconfigPath;
  if (!hasLocalDeps) {
    const extraFiles = [];
    const declaredTypes = Array.isArray(tsconfig.compilerOptions?.types) ? tsconfig.compilerOptions.types : [];
    const viteClient = join(repoRoot, "sdks/react/node_modules/vite/client.d.ts");
    if (declaredTypes.includes("vite/client") && existsSync(viteClient)) {
      extraFiles.push(viteClient);
    }
    if (
      existsSync(join(exampleDir, "vite.config.ts")) ||
      (Array.isArray(tsconfig.include) && tsconfig.include.includes("vite.config.ts"))
    ) {
      const nodeTypesCandidates = [
        join(repoRoot, "node_modules/@types/node/index.d.ts"),
        join(repoRoot, "packages/auth/node_modules/@types/node/index.d.ts"),
      ];
      const nodeTypes = nodeTypesCandidates.find((candidate) => existsSync(candidate));
      if (nodeTypes) {
        extraFiles.push(nodeTypes);
      }
    }
    const tmpConfig = {
      extends: tsconfigPath,
      compilerOptions: {
        baseUrl: repoRoot,
        paths: buildWorkspacePaths(honoStubPath),
        types: [],
      },
      ...(extraFiles.length > 0 ? { files: extraFiles } : {}),
    };
    targetTsconfig = join(tempRoot, `${name}.tsconfig.json`);
    writeFileSync(targetTsconfig, `${JSON.stringify(tmpConfig, null, 2)}\n`);
  }

  const res = spawnSync(process.execPath, [tscBin, "-p", targetTsconfig, "--noEmit"], {
    cwd: exampleDir,
    encoding: "utf8",
  });
  if (res.status !== 0) {
    const output = `${res.stdout ?? ""}${res.stderr ?? ""}`.trim();
    throw new Error(`${name} typecheck failed:\n${output}`);
  }
}

function main() {
  if (!existsSync(tscBin)) {
    console.error(`[examples] FAIL 未找到仓内 TypeScript: ${tscBin}`);
    process.exit(1);
  }
  const examples = readdirSync(examplesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  if (examples.length === 0) {
    console.error("[examples] FAIL examples/* 目录为空");
    process.exit(1);
  }

  const forceOffline = process.argv.includes("--offline");
  const tempRoot = mkdtempSync(join(tmpdir(), "band-auth-examples-"));
  const hasRepoHono = existsSync(join(repoRoot, "node_modules", "hono"));
  const honoStubPath = hasRepoHono ? null : join(tempRoot, "hono.d.ts");
  if (honoStubPath) writeFileSync(honoStubPath, HONO_TYPE_STUB);

  const failures = [];
  try {
    for (const name of examples) {
      try {
        checkExample(name, tempRoot, honoStubPath, forceOffline);
        console.log(`[examples] PASS ${name} (strict tsc --noEmit)`);
      } catch (err) {
        console.error(`[examples] FAIL ${err instanceof Error ? err.message : String(err)}`);
        failures.push(name);
      }
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }

  if (failures.length > 0) {
    console.error(`[examples] 共 ${failures.length}/${examples.length} 个示例校验失败: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(`[examples] 全部 ${examples.length}/${examples.length} 个示例校验通过`);
}

main();
