import { useLocalization } from "@band-auth/react";
import { ShieldAlert } from "lucide-react";
import { BrandPageLoader, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@idp/ui";
import { buildAdminLoginUrl, resolvePortalAccountUrl, type AdminMeResponse } from "@/lib/admin-auth";
import { formatAdminAuthCopy, getAdminAuthCopy } from "@/lib/admin-auth-copy";

export type AuthState =
  | { status: "loading" }
  | { status: "redirecting"; loginUrl: string }
  | { status: "error"; message: string }
  | { status: "authenticated"; me: AdminMeResponse };

export function AuthGate({
  authState,
  impersonatedBy,
  stoppingImpersonation,
  onRetry,
  onStopImpersonating,
  onSignOut,
}: {
  authState: AuthState;
  impersonatedBy: string | null;
  stoppingImpersonation: boolean;
  onRetry: () => void;
  onStopImpersonating: () => void;
  onSignOut: () => void;
}) {
  const { locale, localization } = useLocalization();
  const copy = getAdminAuthCopy(locale);

  if (authState.status === "loading" || authState.status === "redirecting") {
    return (
      <BrandPageLoader
        label={authState.status === "redirecting" ? copy.redirecting : copy.verifying}
        timeoutMessage={localization.common.loadingTimeoutMessage}
        timeoutRetryLabel={localization.common.loadingRetry}
        timeoutDirectLoginLabel={localization.common.loadingDirectLogin}
      />
    );
  }

  if (authState.status === "error") {
    return (
      <div className="flex min-h-svh items-center justify-center bg-background p-6">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-destructive">
              <ShieldAlert className="size-4" aria-hidden="true" />
              {copy.errorTitle}
            </CardTitle>
            <CardDescription>{authState.message}</CardDescription>
          </CardHeader>
          <CardContent className="flex gap-2">
            <Button onClick={onRetry} className="flex-1">
              {copy.retry}
            </Button>
            <Button variant="outline" asChild>
              <a href={buildAdminLoginUrl()}>{copy.goToLogin}</a>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { me } = authState;
  return (
    <div className="flex min-h-svh items-center justify-center bg-background p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-destructive">
            <ShieldAlert className="size-4" aria-hidden="true" />
            {copy.forbiddenTitle}
          </CardTitle>
          <CardDescription>
            {impersonatedBy
              ? formatAdminAuthCopy(copy.impersonatingDescription, {
                  email: me.user.email,
                  adminId: impersonatedBy,
                })
              : formatAdminAuthCopy(copy.forbiddenDescription, { email: me.user.email })}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {impersonatedBy && (
            <Button
              data-testid="admin-impersonation-stop"
              onClick={onStopImpersonating}
              disabled={stoppingImpersonation}
              className="w-full"
            >
              {stoppingImpersonation ? copy.restoring : copy.stopAndRestore}
            </Button>
          )}
          <Button variant="outline" asChild className="flex-1">
            <a href={resolvePortalAccountUrl()}>{copy.goToAccountCenter}</a>
          </Button>
          <Button variant="destructive" onClick={onSignOut}>
            {copy.signOut}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
