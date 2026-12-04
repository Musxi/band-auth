import type { JSX } from "react";
import { AccountView } from "./account/account-view.js";
import type { UserProfileProps } from "./types.js";

/**
 * 嵌入式个人中心组件（向后兼容导出，内部复用 `AccountView` 完整账户中心）。
 */
export function UserProfile({ onUpdate, onError, className, classNames }: UserProfileProps): JSX.Element {
  return (
    <AccountView
      onUpdate={onUpdate}
      onError={onError}
      className={className}
      classNames={classNames}
    />
  );
}
