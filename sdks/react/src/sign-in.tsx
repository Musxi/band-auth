import type { JSX } from "react";
import { SignInForm } from "./auth/sign-in-form.js";
import type { SignInProps } from "./types.js";

/**
 * 嵌入式登录组件（向后兼容导出，内部委托给 `SignInForm`）。
 */
export function SignIn(props: SignInProps): JSX.Element {
  return <SignInForm {...props} />;
}
