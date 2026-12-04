export {
  IdpAuthProvider,
  useBranding,
  useIdpAuth,
  useSession,
} from "./auth-context.js";
export { SignIn } from "./sign-in.js";
export { SignUp } from "./sign-up.js";
export { UserButton } from "./user-button.js";
export { UserProfile } from "./user-profile.js";
export { resolveThemeCssVariables } from "./styles.js";
export type {
  IdpAppearance,
  IdpAuthContextValue,
  IdpAuthProviderProps,
  SignInProps,
  SignInSuccessPayload,
  SignUpProps,
  SignUpSuccessPayload,
  UseBrandingResult,
  UseSessionResult,
  UserButtonProps,
  UserProfileProps,
} from "./types.js";
export { createAuthClient, createIdpClient, IdpError, type IdpClient } from "@idp/js";
