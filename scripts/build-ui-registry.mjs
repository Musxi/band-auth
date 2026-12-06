// shadcn 兼容组件注册表构建与零漂移校验脚本：
// 读取 packages/ui/registry.json 并将各 item 引用的真实源码内容嵌入，
// 按官方 shadcn/registry-item Schema 输出静态分发文件至 docs/brand/registry/<name>.json
// 以及总索引 docs/brand/registry/index.json。
//
// 用法：
//   node scripts/build-ui-registry.mjs          # 构建并写入 docs/brand/registry/*.json
//   node scripts/build-ui-registry.mjs --check  # 仅校验落盘产物与最新源码零漂移，不写入
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const REGISTRY_SOURCE_PATH = join(repoRoot, "packages/ui/registry.json");
const UI_PACKAGE_ROOT = join(repoRoot, "packages/ui");
const OUTPUT_DIR = join(repoRoot, "docs/brand/registry");

const REGISTRY_SCHEMA_URL = "https://ui.shadcn.com/schema/registry.json";
const REGISTRY_ITEM_SCHEMA_URL = "https://ui.shadcn.com/schema/registry-item.json";

const KEBAB_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VALID_REGISTRY_TYPES = new Set([
  "registry:lib",
  "registry:block",
  "registry:component",
  "registry:ui",
  "registry:hook",
  "registry:theme",
  "registry:page",
  "registry:file",
  "registry:style",
  "registry:item",
]);

function normalizeSlashes(p) {
  return p.split(sep).join("/");
}

/**
 * 解析 registry.json 中 file.path 到仓库内真实文件（防路径越界）。
 */
function resolveSourceFile(filePath) {
  if (typeof filePath !== "string" || !filePath.trim()) {
    return null;
  }
  const normalized = filePath.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  const candidates = [
    resolve(repoRoot, normalized),
    resolve(UI_PACKAGE_ROOT, normalized),
  ];

  for (const absPath of candidates) {
    if (absPath !== repoRoot && !absPath.startsWith(`${repoRoot}${sep}`)) {
      continue;
    }
    if (existsSync(absPath)) {
      return {
        absPath,
        repoRelPath: normalizeSlashes(relative(repoRoot, absPath)),
      };
    }
  }
  return null;
}

function defaultFileTypeForItem(itemType, repoRelPath) {
  if (repoRelPath.endsWith(".css")) return "registry:style";
  if (itemType === "registry:style") return "registry:style";
  if (itemType === "registry:lib") return "registry:lib";
  if (itemType === "registry:hook") return "registry:hook";
  if (itemType === "registry:block") return "registry:block";
  if (itemType === "registry:component") return "registry:component";
  return "registry:ui";
}

function buildRegistryArtifacts() {
  if (!existsSync(REGISTRY_SOURCE_PATH)) {
    throw new Error(`缺少组件注册表清单: ${relative(repoRoot, REGISTRY_SOURCE_PATH)}`);
  }

  let registry;
  try {
    registry = JSON.parse(readFileSync(REGISTRY_SOURCE_PATH, "utf8"));
  } catch (err) {
    throw new Error(
      `packages/ui/registry.json 解析失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!registry || typeof registry !== "object" || !Array.isArray(registry.items)) {
    throw new Error("packages/ui/registry.json 顶层必须包含 items 数组");
  }
  if (registry.items.length === 0) {
    throw new Error("packages/ui/registry.json 的 items 不能为空");
  }

  const seenNames = new Set();
  const artifacts = new Map();
  const indexItems = [];

  for (let idx = 0; idx < registry.items.length; idx += 1) {
    const item = registry.items[idx];
    if (!item || typeof item !== "object") {
      throw new Error(`items[${idx}] 必须为对象`);
    }
    if (typeof item.name !== "string" || !KEBAB_NAME_RE.test(item.name)) {
      throw new Error(`items[${idx}].name 必须为 kebab-case 字符串: ${JSON.stringify(item.name)}`);
    }
    if (item.name === "index") {
      throw new Error('items 中禁止使用保留名称 "index"');
    }
    if (seenNames.has(item.name)) {
      throw new Error(`检测到重复的注册项名称: ${item.name}`);
    }
    seenNames.add(item.name);

    if (typeof item.type !== "string" || !VALID_REGISTRY_TYPES.has(item.type)) {
      throw new Error(`注册项 ${item.name} 的 type 非法: ${JSON.stringify(item.type)}`);
    }
    if (!Array.isArray(item.files) || item.files.length === 0) {
      throw new Error(`注册项 ${item.name} 必须包含非空 files 数组`);
    }

    const builtFiles = [];
    const indexFiles = [];

    for (let fIdx = 0; fIdx < item.files.length; fIdx += 1) {
      const fileEntry = item.files[fIdx];
      const rawPath = typeof fileEntry === "string" ? fileEntry : fileEntry?.path;
      const resolved = resolveSourceFile(rawPath);
      if (!resolved) {
        throw new Error(`注册项 ${item.name} 引用的源文件不存在: ${JSON.stringify(rawPath)}`);
      }
      const content = readFileSync(resolved.absPath, "utf8").replace(/\r\n/g, "\n");
      const fileType =
        (typeof fileEntry === "object" && fileEntry?.type) ||
        defaultFileTypeForItem(item.type, resolved.repoRelPath);

      const builtFile = {
        path: resolved.repoRelPath,
        type: fileType,
        ...(typeof fileEntry === "object" && fileEntry?.target ? { target: fileEntry.target } : {}),
        content,
      };
      builtFiles.push(builtFile);

      indexFiles.push({
        path: resolved.repoRelPath,
        type: fileType,
        ...(typeof fileEntry === "object" && fileEntry?.target ? { target: fileEntry.target } : {}),
      });
    }

    const itemPayload = {
      $schema: REGISTRY_ITEM_SCHEMA_URL,
      name: item.name,
      type: item.type,
      title: typeof item.title === "string" && item.title.trim() ? item.title : item.name,
      description: typeof item.description === "string" ? item.description : "",
      ...(Array.isArray(item.dependencies) && item.dependencies.length > 0
        ? { dependencies: item.dependencies }
        : {}),
      ...(Array.isArray(item.devDependencies) && item.devDependencies.length > 0
        ? { devDependencies: item.devDependencies }
        : {}),
      ...(Array.isArray(item.registryDependencies) && item.registryDependencies.length > 0
        ? { registryDependencies: item.registryDependencies }
        : {}),
      files: builtFiles,
      ...(item.cssVars ? { cssVars: item.cssVars } : {}),
      ...(item.css ? { css: item.css } : {}),
      ...(item.tailwind ? { tailwind: item.tailwind } : {}),
      ...(typeof item.docs === "string" && item.docs.trim() ? { docs: item.docs } : {}),
      ...(Array.isArray(item.categories) && item.categories.length > 0
        ? { categories: item.categories }
        : {}),
      ...(item.meta && typeof item.meta === "object" ? { meta: item.meta } : {}),
    };

    artifacts.set(`${item.name}.json`, `${JSON.stringify(itemPayload, null, 2)}\n`);

    indexItems.push({
      name: itemPayload.name,
      type: itemPayload.type,
      title: itemPayload.title,
      description: itemPayload.description,
      ...(itemPayload.dependencies ? { dependencies: itemPayload.dependencies } : {}),
      ...(itemPayload.devDependencies ? { devDependencies: itemPayload.devDependencies } : {}),
      ...(itemPayload.registryDependencies
        ? { registryDependencies: itemPayload.registryDependencies }
        : {}),
      files: indexFiles,
      ...(itemPayload.categories ? { categories: itemPayload.categories } : {}),
      ...(itemPayload.meta ? { meta: itemPayload.meta } : {}),
      registryUrl: `./${item.name}.json`,
    });
  }

  const indexPayload = {
    $schema:
      typeof registry.$schema === "string" && registry.$schema.trim()
        ? registry.$schema
        : REGISTRY_SCHEMA_URL,
    name: typeof registry.name === "string" && registry.name.trim() ? registry.name : "api-band",
    ...(typeof registry.homepage === "string" && registry.homepage.trim()
      ? { homepage: registry.homepage }
      : {}),
    items: indexItems,
  };

  artifacts.set("index.json", `${JSON.stringify(indexPayload, null, 2)}\n`);
  return { artifacts, itemCount: indexItems.length };
}

function main() {
  const args = new Set(process.argv.slice(2));
  const checkMode = args.has("--check");

  let built;
  try {
    built = buildRegistryArtifacts();
  } catch (err) {
    console.error(`[registry] FAIL — ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  const { artifacts, itemCount } = built;

  if (checkMode) {
    const errors = [];
    if (!existsSync(OUTPUT_DIR)) {
      errors.push(`产物目录不存在: ${relative(repoRoot, OUTPUT_DIR)}`);
    } else {
      for (const [fileName, expected] of artifacts.entries()) {
        const targetPath = join(OUTPUT_DIR, fileName);
        if (!existsSync(targetPath)) {
          errors.push(`缺少注册表产物: docs/brand/registry/${fileName}`);
          continue;
        }
        const actual = readFileSync(targetPath, "utf8").replace(/\r\n/g, "\n");
        if (actual !== expected) {
          errors.push(`产物与最新源码漂移: docs/brand/registry/${fileName}`);
        }
      }

      for (const entry of readdirSync(OUTPUT_DIR, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
        if (!artifacts.has(entry.name)) {
          errors.push(`存在已失效的孤儿产物: docs/brand/registry/${entry.name}`);
        }
      }
    }

    if (errors.length > 0) {
      console.error("[registry] FAIL — docs/brand/registry 产物与源码不同步，请运行 pnpm registry:build：");
      for (const err of errors) {
        console.error(`  - ${err}`);
      }
      process.exit(1);
    }

    console.log(`[registry] OK — ${itemCount} 个注册项与 index.json 零漂移校验通过`);
    return;
  }

  mkdirSync(OUTPUT_DIR, { recursive: true });
  let writtenCount = 0;
  let removedCount = 0;

  for (const [fileName, content] of artifacts.entries()) {
    const targetPath = join(OUTPUT_DIR, fileName);
    const existing = existsSync(targetPath)
      ? readFileSync(targetPath, "utf8").replace(/\r\n/g, "\n")
      : null;
    if (existing !== content) {
      writeFileSync(targetPath, content, "utf8");
      writtenCount += 1;
    }
  }

  for (const entry of readdirSync(OUTPUT_DIR, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    if (!artifacts.has(entry.name)) {
      rmSync(join(OUTPUT_DIR, entry.name), { force: true });
      removedCount += 1;
    }
  }

  console.log(
    `[registry] OK — 已生成 ${itemCount} 个组件项与 index.json 至 docs/brand/registry/（更新 ${writtenCount} 个，清理 ${removedCount} 个）`,
  );
}

main();
