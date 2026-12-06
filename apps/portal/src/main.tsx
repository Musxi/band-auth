import React, { Suspense, lazy, type ReactNode } from "react";
import ReactDOM from "react-dom/client";
import { BandAuthProvider, type BandAuthLocalizationOverrides } from "@band-auth/react";
import "@band-auth/react/styles.css";
import { StatePanel } from "@idp/ui";
import "./index.css";
import { ImpersonationBanner } from "./components/impersonation-banner";
import AccountPage from "./account-page";
import HomePage from "./home-page";
import LoginPage from "./login-page";
import { getAuthBaseUrl } from "./lib/auth-api";
import { BrandingProvider } from "./lib/branding";
import { resolveActivePortalRoute } from "./lib/routes";
import { safeNavigate } from "./lib/safe-navigate";

const SignUpPage = lazy(() => import("./sign-up-page"));
const ConsentPage = lazy(() => import("./consent-page"));
const SelectAccountPage = lazy(() => import("./select-account-page"));
const ForgotPasswordPage = lazy(() => import("./forgot-password-page"));
const ResetPasswordPage = lazy(() => import("./reset-password-page"));
const VerifyEmailPage = lazy(() => import("./verify-email-page"));
const OrganizationPage = lazy(() => import("./organization-page"));
const AcceptInvitationPage = lazy(() => import("./accept-invitation-page"));
const DevicePage = lazy(() => import("./device-page"));

const PORTAL_LOCALIZATION: BandAuthLocalizationOverrides = {
  signUp: {
    submitButton: "注册并发送验证邮件",
    resendButton: "重发验证邮件",
  },
};

function getClientIdFromQuery(): string | undefined {
  if (typeof window === "undefined") return undefined;
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("client_id")?.trim() || params.get("clientId")?.trim();
  return raw || undefined;
}

function PortalProviderRoot({ children }: { children: ReactNode }) {
  const clientId = getClientIdFromQuery();
  return (
    <BandAuthProvider
      baseUrl={getAuthBaseUrl()}
      clientId={clientId}
      localization={PORTAL_LOCALIZATION}
      navigate={(url) => {
        safeNavigate(url);
      }}
    >
      <BrandingProvider>{children}</BrandingProvider>
    </BandAuthProvider>
  );
}

const activeRoute = resolveActivePortalRoute(window.location.pathname);

const page =
  activeRoute === "organization" ? (
    <OrganizationPage />
  ) : activeRoute === "acceptInvitation" ? (
    <AcceptInvitationPage />
  ) : activeRoute === "device" ? (
    <DevicePage />
  ) : activeRoute === "consent" ? (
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
    <PortalProviderRoot>
      <ImpersonationBanner />
      <Suspense
        fallback={
          <main className="min-h-svh bg-background px-4 py-12">
            <div className="mx-auto max-w-md">
              <StatePanel mode="loading" skeletonRows={3} />
            </div>
          </main>
        }
      >
        {page}
      </Suspense>
    </PortalProviderRoot>
  </React.StrictMode>,
);
