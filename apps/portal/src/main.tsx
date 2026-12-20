import { loginLocale, requestedLoginLocale } from "@band-auth/js";
import React, { Suspense, lazy, type ReactNode } from "react";
import ReactDOM from "react-dom/client";
import {
  BandAuthProvider,
  type BandAuthProviderProps,
} from "@band-auth/react";
import "@band-auth/react/styles.css";
import "./index.css";
import { ImpersonationBanner } from "./components/impersonation-banner";
import { PortalBrandLoader } from "./components/portal-brand-loader";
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
const WorkspaceInvitationPage = lazy(() => import("./workspace-invitation-page"));
const DevicePage = lazy(() => import("./device-page"));
const ErrorPage = lazy(() => import("./error-page"));

interface PortalBootstrapPayload {
  branding?: BandAuthProviderProps["initialBranding"] | null;
  loginMethods?: BandAuthProviderProps["initialLoginMethods"] | null;
}

function parseClientIdFromOAuthQuery(rawQuery: string): string | undefined {
  let candidate = rawQuery.trim();
  if (!candidate) return undefined;
  const extract = (text: string): string | undefined => {
    const qIdx = text.indexOf("?");
    const qs = qIdx >= 0 ? text.slice(qIdx + 1) : text;
    if (!qs) return undefined;
    const p = new URLSearchParams(qs);
    return p.get("client_id")?.trim() || p.get("clientId")?.trim() || undefined;
  };
  const direct = extract(candidate);
  if (direct) return direct;
  if (/%[0-9a-fA-F]{2}/.test(candidate)) {
    try {
      candidate = decodeURIComponent(candidate);
      return extract(candidate);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function getClientIdFromQuery(): string | undefined {
  if (typeof window === "undefined") return undefined;
  const params = new URLSearchParams(window.location.search);
  const direct = params.get("client_id")?.trim() || params.get("clientId")?.trim();
  if (direct) return direct;
  const oauthQuery = params.get("oauth_query");
  return oauthQuery ? parseClientIdFromOAuthQuery(oauthQuery) : undefined;
}

function readBootstrapPayload(): PortalBootstrapPayload | null {
  if (typeof document === "undefined") return null;
  const el = document.getElementById("__BAND_AUTH_BOOTSTRAP__");
  const raw = el?.textContent?.trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as PortalBootstrapPayload;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

const INITIAL_BOOTSTRAP = readBootstrapPayload();
const locale = loginLocale(requestedLoginLocale(new URLSearchParams(location.search)),
  INITIAL_BOOTSTRAP?.branding?.branding.defaultLocale, navigator.languages);
document.documentElement.lang = locale;

function PortalProviderRoot({ children }: { children: ReactNode }) {
  const clientId = getClientIdFromQuery();
  return (
    <BandAuthProvider
      locale={locale}
      baseUrl={getAuthBaseUrl()}
      clientId={clientId}
      initialBranding={INITIAL_BOOTSTRAP?.branding ?? undefined}
      initialLoginMethods={INITIAL_BOOTSTRAP?.loginMethods ?? undefined}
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
  ) : activeRoute === "workspaceInvitations" ? (
    <WorkspaceInvitationPage />
  ) : activeRoute === "device" ? (
    <DevicePage />
  ) : activeRoute === "error" ? (
    <ErrorPage />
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
          <main className="min-h-svh bg-background">
            <PortalBrandLoader />
          </main>
        }
      >
        {page}
      </Suspense>
    </PortalProviderRoot>
  </React.StrictMode>,
);
