import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";
import { StatePanel } from "@idp/ui";
import "./index.css";
import { ImpersonationBanner } from "./components/impersonation-banner";
import { BrandingProvider } from "./lib/branding";
import { resolveActivePortalRoute } from "./lib/routes";

const HomePage = lazy(() => import("./home-page"));
const LoginPage = lazy(() => import("./login-page"));
const SignUpPage = lazy(() => import("./sign-up-page"));
const AccountPage = lazy(() => import("./account-page"));
const ConsentPage = lazy(() => import("./consent-page"));
const SelectAccountPage = lazy(() => import("./select-account-page"));
const ForgotPasswordPage = lazy(() => import("./forgot-password-page"));
const ResetPasswordPage = lazy(() => import("./reset-password-page"));
const VerifyEmailPage = lazy(() => import("./verify-email-page"));

const activeRoute = resolveActivePortalRoute(window.location.pathname);

const page =
  activeRoute === "consent" ? (
    <ConsentPage />
  ) : activeRoute === "selectAccount" ? (
    <SelectAccountPage />
  ) : activeRoute === "forgotPassword" ? (
    <ForgotPasswordPage />
  ) : activeRoute === "resetPassword" ? (
    <ResetPasswordPage />
  ) : activeRoute === "verifyEmail" ? (
    <VerifyEmailPage />
  ) : activeRoute === "signUp" ? (
    <SignUpPage />
  ) : activeRoute === "account" ? (
    <AccountPage />
  ) : activeRoute === "login" ? (
    <LoginPage />
  ) : (
    <HomePage />
  );

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrandingProvider>
      <ImpersonationBanner />
      <Suspense
        fallback={
          <div className="mx-auto max-w-md px-4 py-12">
            <StatePanel mode="loading" skeletonRows={3} />
          </div>
        }
      >
        {page}
      </Suspense>
    </BrandingProvider>
  </React.StrictMode>,
);
