import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import HomePage from "./HomePage";
import LoginPage from "./LoginPage";
import SignUpPage from "./SignUpPage";
import AccountPage from "./AccountPage";
import ConsentPage from "./ConsentPage";
import SelectAccountPage from "./SelectAccountPage";
import ForgotPasswordPage from "./ForgotPasswordPage";
import ResetPasswordPage from "./ResetPasswordPage";
import VerifyEmailPage from "./VerifyEmailPage";
import { ImpersonationBanner } from "./components/ImpersonationBanner";

const path = window.location.pathname.replace(/\/$/, "");
const page = path.endsWith("/consent")
  ? <ConsentPage />
  : path.endsWith("/select-account")
    ? <SelectAccountPage />
    : path.endsWith("/forgot-password")
      ? <ForgotPasswordPage />
      : path.endsWith("/reset-password")
        ? <ResetPasswordPage />
        : path.endsWith("/verify-email")
          ? <VerifyEmailPage />
          : path.endsWith("/sign-up")
            ? <SignUpPage />
            : path.endsWith("/account")
              ? <AccountPage />
              : path.endsWith("/login")
                ? <LoginPage />
                : <HomePage />;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <>
      <ImpersonationBanner />
      {page}
    </>
  </React.StrictMode>,
);
