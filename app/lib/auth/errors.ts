export type AuthErrorCode =
  | "AUTH_CONFIGURATION_INVALID"
  | "AUTH_ADAPTER_UNAVAILABLE"
  | "AUTH_AUDIT_UNAVAILABLE"
  | "AUTHENTICATION_REQUIRED"
  | "AUTHENTICATION_EXPIRED"
  | "AUTHENTICATION_INVALID"
  | "AUTHORIZATION_DENIED"
  | "TENANT_MISMATCH"
  | "TENANT_PRINCIPAL_INVALID"
  /** Tony (12/12/2026, "PASSO 1"): recorded in the audit; callers receive AUTHENTICATION_REQUIRED / AUTHENTICATION_INVALID. */
  | "COMPANY_SUSPENDED"
  | "COMPANY_STATUS_UNAVAILABLE";

export class AuthenticationError extends Error {
  readonly code: AuthErrorCode;
  constructor(code: AuthErrorCode) { super(code); this.name = "AuthenticationError"; this.code = code; }
}

export function authFail(code: AuthErrorCode): never { throw new AuthenticationError(code); }
