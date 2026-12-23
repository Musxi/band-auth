/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useEffect, useState, type JSX } from "react";
import type { AuthViewName, AuthViewProps } from "../types.js";
import {
  EmailCallbackView,
  ForgotPasswordForm,
  ResetPasswordForm,
} from "./password-recovery-views.js";
import { SignInForm } from "./sign-in-form.js";
import { SignUpForm } from "./sign-up-form.js";

/**
 * 统一认证视图容器：支持在 sign-in / sign-up / forgot-password / reset-password /
 * magic-link / email-otp / phone / two-factor / recover / callback 之间切换或直接挂载。
 */
export function AuthView({
  view: controlledView,
  defaultView = "sign-in",
  onViewChange,
  token,
  oauthQuery,
  socialQuery,
  callbackURL,
  redirectTo,
  signInUrl,
  signUpUrl,
  forgotPasswordUrl,
  onForgotPasswordClick,
  onSignUpClick,
  allowSignup,
  hideHeader,
  hideLegalLinks,
  oauthPopup,
  bffBasePath,
  onSuccess,
  onError,
  className,
  classNames,
}: AuthViewProps): JSX.Element {
  const [internalView, setInternalView] = useState<AuthViewName>(controlledView ?? defaultView);

  useEffect(() => {
    if (controlledView) {
      setInternalView(controlledView);
    }
  }, [controlledView]);

  const activeView = controlledView ?? internalView;

  function switchView(next: AuthViewName) {
    if (!controlledView) {
      setInternalView(next);
    }
    onViewChange?.(next);
  }

  if (activeView === "sign-up") {
    return (
      <SignUpForm
        allowSignup={allowSignup}
        callbackURL={callbackURL}
        signInUrl={signInUrl}
        onSignInClick={signInUrl ? undefined : () => switchView("sign-in")}
        hideHeader={hideHeader}
        onSuccess={onSuccess}
        onError={onError}
        className={className}
        classNames={classNames}
      />
    );
  }

  if (activeView === "forgot-password") {
    return (
      <ForgotPasswordForm
        redirectTo={redirectTo}
        hideHeader={hideHeader}
        onBackToSignIn={() => switchView("sign-in")}
        onError={onError}
        className={className}
        classNames={classNames}
      />
    );
  }

  if (activeView === "reset-password") {
    return (
      <ResetPasswordForm
        token={token}
        hideHeader={hideHeader}
        onSuccess={() => onSuccess?.({ verified: true })}
        onBackToSignIn={() => switchView("sign-in")}
        onError={onError}
        className={className}
        classNames={classNames}
      />
    );
  }

  if (activeView === "callback") {
    return (
      <EmailCallbackView
        token={token}
        callbackURL={callbackURL}
        hideHeader={hideHeader}
        onSuccess={() => onSuccess?.({ verified: true })}
        onBackToSignIn={() => switchView("sign-in")}
        onError={onError}
        className={className}
        classNames={classNames}
      />
    );
  }

  const initialTab =
    activeView === "magic-link"
      ? "magic_link"
      : activeView === "email-otp"
        ? "email_otp"
        : activeView === "phone"
          ? "phone_otp"
          : undefined;

  const initialTwoFactorMode =
    activeView === "two-factor" ? "totp" : activeView === "recover" ? "backup" : null;

  return (
    <SignInForm
      initialTab={initialTab}
      initialTwoFactorMode={initialTwoFactorMode}
      oauthQuery={oauthQuery}
      socialQuery={socialQuery}
      callbackURL={callbackURL}
      oauthPopup={oauthPopup}
      bffBasePath={bffBasePath}
      forgotPasswordUrl={forgotPasswordUrl}
      onForgotPasswordClick={onForgotPasswordClick ?? (forgotPasswordUrl ? undefined : () => switchView("forgot-password"))}
      signUpUrl={signUpUrl}
      onSignUpClick={onSignUpClick ?? (signUpUrl ? undefined : () => switchView("sign-up"))}
      hideHeader={hideHeader}
      hideLegalLinks={hideLegalLinks}
      onSuccess={onSuccess}
      onError={onError}
      className={className}
      classNames={classNames}
    />
  );
}
