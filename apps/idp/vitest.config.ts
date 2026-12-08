import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineWorkersConfig, readD1Migrations } from "@cloudflare/vitest-pool-workers/config";

const currentDir = path.dirname(fileURLToPath(import.meta.url));

export default defineWorkersConfig(async () => {
  // Wrangler loadDotDevDotVars(path, "test") 若找不到 .dev.vars.test 会回退加载本地开发用的 .dev.vars；
  // 确保存在受 .gitignore (.dev.vars.*) 忽略的空 .dev.vars.test，彻底阻断本地 .dev.vars 污染测试绑定。
  const testDevVarsPath = path.join(currentDir, ".dev.vars.test");
  if (!fs.existsSync(testDevVarsPath)) {
    fs.writeFileSync(testDevVarsPath, "# Isolated empty test vars for vitest-pool-workers (gitignored)\n", "utf8");
  }

  const migrationsPath = path.join(currentDir, "migrations");
  const migrations = await readD1Migrations(migrationsPath);

  return {
    test: {
      setupFiles: ["./test/apply-migrations.ts"],
      testTimeout: 30_000,
      poolOptions: {
        workers: {
          singleWorker: true,
          isolatedStorage: true,
          wrangler: { configPath: "./wrangler.test.jsonc", environment: "test" },
          miniflare: {
            bindings: {
              TEST_MIGRATIONS: migrations,
            },
          },
        },
      },
    },
  };
});
