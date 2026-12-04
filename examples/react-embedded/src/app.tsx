import { useMemo, useState } from "react";
import {
  IdpAuthProvider,
  SignIn,
  SignUp,
  UserButton,
  UserProfile,
  useBranding,
  useSession,
} from "@idp/react";

const IDP_BASE_URL =
  import.meta.env.VITE_IDP_BASE_URL || "https://auth.example.com";
const IDP_CLIENT_ID = import.meta.env.VITE_IDP_CLIENT_ID || "cs_live_app_demo";

type ActiveView = "signIn" | "signUp" | "profile";

function WorkspaceShell() {
  const { loaded, isAuthenticated, user } = useSession();
  const branding = useBranding();
  const [view, setView] = useState<ActiveView>("signIn");

  const oauthQuery = useMemo(
    () =>
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("oauth_query") ?? undefined
        : undefined,
    [],
  );

  return (
    <div style={{ maxWidth: 720, margin: "40px auto", padding: "0 16px" }}>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 24,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {branding.logoUrl && (
            <img
              src={branding.logoUrl}
              alt={branding.brandName}
              style={{ height: 28, objectFit: "contain" }}
            />
          )}
          <strong>{branding.brandName}</strong>
        </div>
        <UserButton
          showEmail
          onProfileClick={() => setView("profile")}
          onSignInClick={() => setView("signIn")}
        />
      </header>

      {!loaded ? (
        <p>正在加载会话状态…</p>
      ) : isAuthenticated && user ? (
        <section>
          <p style={{ marginBottom: 16 }}>
            已登录：{user.name || user.email}
          </p>
          <UserProfile />
        </section>
      ) : view === "signUp" ? (
        <SignUp
          onSignInClick={() => setView("signIn")}
          onSuccess={() => setView("signIn")}
        />
      ) : (
        <SignIn
          oauthQuery={oauthQuery}
          onSignUpClick={() => setView("signUp")}
          onSuccess={(payload) => {
            if (payload.redirectUrl) {
              window.location.assign(payload.redirectUrl);
            }
          }}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <IdpAuthProvider
      baseUrl={IDP_BASE_URL}
      clientId={IDP_CLIENT_ID}
      appearance={{
        variables: {
          borderRadius: "8px",
        },
      }}
    >
      <WorkspaceShell />
    </IdpAuthProvider>
  );
}
