#!/usr/bin/env node
// 从 tests/fr-catalog.json 生成 tests/FR-TEST-MATRIX.md。矩阵禁止手写。
import { readFileSync, writeFileSync } from "node:fs";
import { loadCatalog, renderMatrix, MATRIX_PATH } from "../lib/fr-catalog.mjs";

const catalog = loadCatalog();
const output = renderMatrix(catalog);

if (process.argv.includes("--check")) {
  const current = readFileSync(MATRIX_PATH, "utf8");
  if (current !== output) {
    console.error("[fr-matrix] OUT OF SYNC: 矩阵与 catalog 不一致，请运行 node scripts/generate-fr-matrix.mjs");
    process.exit(1);
  }
  console.log(`[fr-matrix] in sync (${catalog.frs.length} FR)`);
} else {
  writeFileSync(MATRIX_PATH, output, "utf8");
  console.log(`[fr-matrix] generated ${MATRIX_PATH} (${catalog.frs.length} FR)`);
}
