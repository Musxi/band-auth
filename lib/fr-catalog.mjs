// FR 单一真相源的加载、校验与矩阵渲染。
// 唯一数据源：tests/fr-catalog.json；tests/FR-TEST-MATRIX.md 由本模块生成，禁止手写。
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "..");
export const CATALOG_PATH = path.join(ROOT, "tests/fr-catalog.json");
export const MATRIX_PATH = path.join(ROOT, "tests/FR-TEST-MATRIX.md");

export const FIELDS = ["case", "fr", "summary", "gate", "owner", "wave", "level", "status", "evidence", "blocker"];
export const GATES = ["A", "B"];
export const WAVES = [0, 1, 2, 3, 4, 5];
export const LEVELS = ["unit", "integration", "e2e", "conformance", "ops", "manual"];
export const STATUSES = ["待写", "已实现", "已实现（子集）", "已通过", "已通过（子集）"];
export const EXPECTED_COUNT = 92;

export function loadCatalog(file = CATALOG_PATH) {
  const text = readFileSync(file, "utf8");
  const catalog = JSON.parse(text);
  if (!catalog || typeof catalog !== "object" || !Array.isArray(catalog.frs)) {
    throw new Error(`${file}: missing frs array`);
  }
  return catalog;
}

export function shortFr(fr) {
  return String(fr).replace(/^FR-/, "");
}

export function expandCovers(text) {
  const out = new Set();
  for (const raw of String(text ?? "").split(/[、,]/)) {
    const part = raw.trim();
    if (!part) continue;
    const range = part.match(/^([A-Za-z]+)(\d+)[–-]([A-Za-z]*)(\d+)([a-z]?)$/);
    if (range) {
      const [, prefix, from, secondPrefix, to, suffix] = range;
      const a = Number(from);
      const b = Number(to);
      if (b < a || b - a > 200) throw new Error(`invalid range: ${part}`);
      const targetPrefix = secondPrefix || prefix;
      for (let i = a; i <= b; i++) out.add(`${targetPrefix}${String(i).padStart(2, "0")}${suffix}`);
      continue;
    }
    out.add(part);
  }
  return out;
}

export function computeStats(frs) {
  const gate = Object.fromEntries(GATES.map((g) => [g, 0]));
  const status = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  const wave = Object.fromEntries(WAVES.map((w) => [w, 0]));
  for (const f of frs) {
    if (f.gate in gate) gate[f.gate]++;
    if (f.status in status) status[f.status]++;
    if (wave[f.wave] !== undefined) wave[f.wave]++;
  }
  return { total: frs.length, gate, status, wave };
}

// 返回问题列表；空数组表示通过。不抛异常，便于 CI 一次汇总全部问题。
export function validateCatalog(catalog) {
  const issues = [];
  const fail = (msg) => issues.push(msg);

  if (catalog.version !== "1.0") fail(`version 应为 1.0，实际 ${catalog.version}`);
  for (const [key, rel] of Object.entries(catalog.baseline ?? {})) {
    if (!existsSync(path.join(ROOT, rel))) fail(`baseline.${key} 文件不存在: ${rel}`);
  }
  if (!String(catalog.statusModel ?? "").includes("待写")) fail("statusModel 缺失");

  const frs = catalog.frs ?? [];
  if (frs.length !== EXPECTED_COUNT) fail(`FR 数量应为 ${EXPECTED_COUNT}，实际 ${frs.length}`);

  const cases = new Set();
  const frIds = new Set();
  for (const [i, f] of frs.entries()) {
    const at = `frs[${i}]`;
    for (const field of FIELDS) {
      if (!(field in f)) {
        fail(`${at} 缺字段 ${field}`);
        continue;
      }
      if (field === "wave") {
        if (!WAVES.includes(f.wave)) fail(`${at}.wave 非法: ${f.wave}`);
      } else if (typeof f[field] !== "string" || !f[field].trim()) {
        fail(`${at}.${field} 为空或非字符串`);
      }
    }
    if (cases.has(f.case)) fail(`${at}.case 重复: ${f.case}`);
    if (frIds.has(f.fr)) fail(`${at}.fr 重复: ${f.fr}`);
    cases.add(f.case);
    frIds.add(f.fr);
    if (f.case !== `TC-FR-${shortFr(f.fr)}`) fail(`${at} 用例 ID 与 FR 不匹配: ${f.case} / ${f.fr}`);
    if (!GATES.includes(f.gate)) fail(`${at}.gate 非法: ${f.gate}`);
    if (!LEVELS.includes(f.level)) fail(`${at}.level 非法: ${f.level}`);
    if (!STATUSES.includes(f.status)) fail(`${at}.status 非法: ${f.status}`);
    if (f.status !== "待写" && f.evidence === "—") fail(`${at} 已标记 ${f.status} 但无证据路径`);
    if (/^tests\//.test(f.evidence) && !existsSync(path.join(ROOT, f.evidence))) {
      fail(`${at} 证据路径不存在: ${f.evidence}`);
    }
    if (/[|]/.test(f.summary)) fail(`${at}.summary 含未转义竖线，会破坏表格列`);
  }

  // 套件必须覆盖每一条 FR（别名 FR 亦须显式归属）
  const covered = new Set();
  for (const s of catalog.suites ?? []) {
    for (const code of expandCovers(s.covers)) covered.add(code);
  }
  for (const f of frs) {
    if (!covered.has(shortFr(f.fr))) fail(`${f.fr} 未被任何测试套件覆盖`);
  }

  // 审计编号映射必须指向真实 FR
  for (const a of catalog.auditMap ?? []) {
    for (const ref of String(a.fr).replace(/^FR-/, "").split("/")) {
      if (!frIds.has(`FR-${ref.trim()}`)) fail(`审计 ${a.id} 指向不存在的 FR-${ref.trim()}`);
    }
  }

  // 父子关系引用的编号必须存在
  for (const p of catalog.parentChild ?? []) {
    for (const code of String(p.group).split(/\s*\/\s*/)) {
      if (!frIds.has(`FR-${code}`)) fail(`父子关系 ${p.group} 引用不存在的 FR-${code}`);
    }
  }

  return issues;
}

const RISK_HEADER = [
  "| 用例 ID | FR | 需求摘要 | Gate | 主责 | Wave | 测试层级 | 状态 | 证据 / 测试路径 | 阻塞 / 备注 |",
  "|---|---|---|---|---|---|---|---|---|---|",
];

function tableRow(cells) {
  return `| ${cells.map((c) => String(c).trim()).join(" | ")} |`;
}

export function renderMatrix(catalog) {
  const stats = computeStats(catalog.frs);
  const statusSummary = STATUSES.filter((s) => stats.status[s] > 0)
    .map((s) => `${s} **${stats.status[s]}**`)
    .join(" / ");

  const baselineRefs = Object.values(catalog.baseline ?? {})
    .map((rel) => `\`${rel}\``)
    .join("、");

  const lines = [
    `# FR 测试用例矩阵（${stats.total} 条）`,
    "",
    `> 关联公开基线文档：${baselineRefs}`,
    ">",
    "> **本表只做追踪，不复制验收准则。** 本表只记录摘要、Gate、主责、Wave、测试层级、状态、证据路径和阻塞。",
    ">",
    "> 主责：`平台` / `租户` / `平台+租户`；具体负责人由 Wave 排期时填写。",
    ">",
    "> 状态模型：`待写` → `已实现` → `已通过`；部分完成标 `已实现（子集）` / `已通过（子集）`；被外部条件阻塞时状态仍可写 `待写`，在“阻塞/备注”列说明。",
    "",
    `统计：共 **${stats.total}** 条；Gate-A **${stats.gate.A}** / Gate-B **${stats.gate.B}**；状态 ${statusSummary}。`,
    "",
    "## 一、矩阵",
    "",
    ...RISK_HEADER,
    ...catalog.frs.map((f) => tableRow(FIELDS.map((k) => f[k]))),
    "",
    "## 二、测试套件分组（不要按 FR 编号建 92 个独立文件）",
    "",
    tableRow(["套件", "覆盖 FR", "说明"]),
    "|---|---|---|",
    ...catalog.suites.map((s) => tableRow([s.name, s.covers, s.note])),
    "",
    "## 三、FR 父子关系与测试归属",
    "",
    tableRow(["组", "关系", "测试处理"]),
    "|---|---|---|",
    ...catalog.parentChild.map((p) => tableRow([p.group, p.relation, p.handling])),
    "",
    "## 四、审计编号 → FR 映射",
    "",
    tableRow(["审计编号", "实际内容", "FR", "证据"]),
    "|---|---|---|---|",
    ...catalog.auditMap.map((a) => tableRow([a.id, a.content, a.fr, a.evidence])),
    "",
    "## 五、当前状态说明",
    "",
    ...catalog.statusNotes.map((n) => `- ${n}`),
    "",
  ];
  return lines.join("\n");
}
