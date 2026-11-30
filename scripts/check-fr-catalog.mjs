#!/usr/bin/env node
// Wave 0 门禁：单一真相源结构、数量、Gate 统计、套件覆盖、审计映射、证据路径、生成一致性。
import { readFileSync } from "node:fs";
import {
  loadCatalog,
  validateCatalog,
  renderMatrix,
  computeStats,
  MATRIX_PATH,
} from "../lib/fr-catalog.mjs";

const catalog = loadCatalog();
const issues = validateCatalog(catalog);

try {
  if (readFileSync(MATRIX_PATH, "utf8") !== renderMatrix(catalog)) {
    issues.push("矩阵与 catalog 不一致：请运行 node scripts/generate-fr-matrix.mjs");
  }
} catch (err) {
  issues.push(`无法读取矩阵: ${err.message}`);
}

if (issues.length) {
  console.error(`[fr-catalog] FAILED (${issues.length}):`);
  for (const issue of issues) console.error(`  - ${issue}`);
  process.exit(1);
}

const s = computeStats(catalog.frs);
const status = Object.entries(s.status)
  .filter(([, n]) => n > 0)
  .map(([k, n]) => `${k}=${n}`)
  .join(", ");
const wave = Object.entries(s.wave)
  .map(([k, n]) => `W${k}=${n}`)
  .join(" ");
console.log(
  `[fr-catalog] OK: ${s.total} FR, Gate-A=${s.gate.A}, Gate-B=${s.gate.B}; ${status}; ${wave}; ` +
    `${catalog.suites.length} suites, ${catalog.auditMap.length} audit mappings`,
);
