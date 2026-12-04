import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * 样式类名插槽配置：允许宿主应用按组件结构插槽定制 CSS 类名。
 */
export interface BandAuthClassNames {
  root?: string;
  card?: string;
  header?: string;
  title?: string;
  description?: string;
  content?: string;
  footer?: string;
  button?: string;
  primaryButton?: string;
  outlineButton?: string;
  destructiveButton?: string;
  input?: string;
  label?: string;
  error?: string;
  notice?: string;
  tabs?: string;
  tab?: string;
  nav?: string;
  navItem?: string;
  badge?: string;
  avatar?: string;
  modal?: string;
  table?: string;
  row?: string;
  separator?: string;
}

export type BandAuthClassNameSlot = keyof BandAuthClassNames;

/**
 * 合并条件类名并解析 Tailwind 冲突。
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/**
 * 合并基础类名与多组插槽覆写对象。
 */
export function resolveSlotClassName(
  slot: BandAuthClassNameSlot,
  baseClassName?: string,
  ...overrides: Array<BandAuthClassNames | undefined>
): string | undefined {
  const merged = cn(baseClassName, ...overrides.map((item) => item?.[slot]));
  return merged || undefined;
}

/**
 * 合并多个 `BandAuthClassNames` 插槽对象（后者优先级更高）。
 */
export function mergeClassNames(
  ...items: Array<BandAuthClassNames | undefined>
): BandAuthClassNames {
  const result: BandAuthClassNames = {};
  const slots: BandAuthClassNameSlot[] = [
    "root",
    "card",
    "header",
    "title",
    "description",
    "content",
    "footer",
    "button",
    "primaryButton",
    "outlineButton",
    "destructiveButton",
    "input",
    "label",
    "error",
    "notice",
    "tabs",
    "tab",
    "nav",
    "navItem",
    "badge",
    "avatar",
    "modal",
    "table",
    "row",
    "separator",
  ];
  for (const slot of slots) {
    const val = cn(...items.map((item) => item?.[slot]));
    if (val) {
      result[slot] = val;
    }
  }
  return result;
}
