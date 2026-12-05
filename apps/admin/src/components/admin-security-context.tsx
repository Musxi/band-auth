import { createContext, useContext } from "react";

export interface AdminSecurityState {
  requireAdmin2FA: boolean;
  twoFactorEnabled: boolean;
}

const AdminSecurityContext = createContext<AdminSecurityState>({
  requireAdmin2FA: false,
  twoFactorEnabled: false,
});

export const AdminSecurityProvider = AdminSecurityContext.Provider;

export function useAdminSecurity(): AdminSecurityState {
  return useContext(AdminSecurityContext);
}
