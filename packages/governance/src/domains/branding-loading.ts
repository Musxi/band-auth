import {
  AppError,
  isTenantLoadingPreset,
  sanitizeTenantLoadingMessage,
  type TenantLoadingConfigPatch,
} from "@idp/contracts";

export function sanitizeLoadingPatch(raw: unknown): TenantLoadingConfigPatch | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("invalid_request", "loading 必须为对象或 null");
  }
  const obj = raw as Record<string, unknown>;
  const patch: TenantLoadingConfigPatch = {};
  if (obj.preset !== undefined) {
    if (!isTenantLoadingPreset(obj.preset)) {
      throw new AppError("invalid_request", "loading.preset 仅允许 bar / skeleton / ring");
    }
    patch.preset = obj.preset;
  }
  if (obj.message !== undefined) {
    if (obj.message === null || obj.message === "") {
      patch.message = null;
    } else if (typeof obj.message === "string") {
      patch.message = sanitizeTenantLoadingMessage(obj.message);
    } else {
      throw new AppError("invalid_request", "loading.message 必须为字符串或 null");
    }
  }
  if (obj.showTopProgress !== undefined) {
    if (typeof obj.showTopProgress !== "boolean") {
      throw new AppError("invalid_request", "loading.showTopProgress 必须为布尔值");
    }
    patch.showTopProgress = obj.showTopProgress;
  }
  return patch;
}
