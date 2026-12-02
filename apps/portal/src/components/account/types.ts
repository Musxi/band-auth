export type AccountTab = "profile" | "security" | "methods" | "devices" | "deletion";

export interface AccountBanner {
  type: "success" | "error";
  text: string;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return iso;
  }
}
