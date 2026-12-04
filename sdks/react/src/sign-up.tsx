import type { JSX } from "react";
import { SignUpForm } from "./auth/sign-up-form.js";
import type { SignUpProps } from "./types.js";

/**
 * 嵌入式注册组件（向后兼容导出，内部委托给 `SignUpForm`）。
 */
export function SignUp(props: SignUpProps): JSX.Element {
  return <SignUpForm {...props} />;
}
