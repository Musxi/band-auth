/**
 * Band Auth 全项目统一版本号单一真相源（Single Source of Truth）。
 *
 * 版本号格式：`<SemVer> (<YYYYMMDD>v<N>)`
 * - 同日重复发版：顺延构建序号（如 `20261207v1` -> `20261207v2`）
 * - 跨日发版：重置构建序号为 `v1`（如 `20261208v1`）
 */

export const APP_VERSION = "1.0.0";
export const BUILD_VERSION = "20261207v1";
export const DISPLAY_VERSION = "1.0.0 (20261207v1)";
export const GIT_TAG = "v1.0.0-20261207v1";
export const DOCKER_TAG = "1.0.0-20261207v1";
export const DOCKER_FLOATING_TAG = "1";

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
}

export interface ParsedBuildVersion {
  date: string;
  seq: number;
}

const SEMVER_RX = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;
const BUILD_VERSION_RX = /^(\d{8})v([1-9]\d*)$/;
const YYYYMMDD_RX = /^(\d{4})(\d{2})(\d{2})$/;

function isValidCalendarDate(yyyymmdd: string): boolean {
  const match = YYYYMMDD_RX.exec(yyyymmdd);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * 解析语义化版本号（允许可选 `v` 前缀与 prerelease/build 后缀）。
 */
export function parseSemver(raw: string | null | undefined): ParsedSemver | null {
  if (!raw) return null;
  const match = SEMVER_RX.exec(raw.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

/**
 * 比较两个语义化版本号：a < b 返回 -1，a === b 返回 0，a > b 返回 1。
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;
  return 0;
}

/**
 * 解析日期构建号 `YYYYMMDDvN`（如 `20261207v1`）。
 */
export function parseBuildVersion(raw: string | null | undefined): ParsedBuildVersion | null {
  if (!raw) return null;
  const match = BUILD_VERSION_RX.exec(raw.trim());
  if (!match) return null;
  const date = match[1]!;
  const seq = Number(match[2]);
  if (!isValidCalendarDate(date)) return null;
  if (!Number.isSafeInteger(seq) || seq < 1) return null;
  return { date, seq };
}

/**
 * 比较两个日期构建号：a < b 返回 -1，a === b 返回 0，a > b 返回 1。
 */
export function compareBuildVersion(a: string, b: string): -1 | 0 | 1 {
  const pa = parseBuildVersion(a);
  const pb = parseBuildVersion(b);
  if (!pa || !pb) return 0;
  if (pa.date !== pb.date) return pa.date < pb.date ? -1 : 1;
  if (pa.seq !== pb.seq) return pa.seq < pb.seq ? -1 : 1;
  return 0;
}

/**
 * 根据当前构建号与目标日期（`YYYYMMDD`）计算下一个构建号：
 * - 同日：`vN -> v(N+1)`
 * - 跨日或无法解析旧构建号：重置为 `${todayYyyymmdd}v1`
 */
export function computeNextBuildVersion(
  currentBuild: string | null | undefined,
  todayYyyymmdd: string,
): string {
  const cleanToday = todayYyyymmdd.trim();
  if (!YYYYMMDD_RX.test(cleanToday)) {
    throw new Error(`Invalid todayYyyymmdd "${todayYyyymmdd}", expected YYYYMMDD`);
  }
  if (!isValidCalendarDate(cleanToday)) {
    throw new Error(`Invalid calendar date "${todayYyyymmdd}"`);
  }

  const parsed = parseBuildVersion(currentBuild);
  if (parsed && parsed.date === cleanToday) {
    return `${cleanToday}v${parsed.seq + 1}`;
  }
  return `${cleanToday}v1`;
}
