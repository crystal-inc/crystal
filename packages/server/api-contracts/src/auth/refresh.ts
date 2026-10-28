/** A secret operation identifier, kept until the refresh result is confirmed. Never put in URLs/logs. */
export const AUTH_REFRESH_ATTEMPT_HEADER = 'x-crystal-refresh-attempt';

/** 256 random bits encoded as unpadded base64url; rejects the noncanonical final bits. */
export function isAuthRefreshAttempt(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(value)
  );
}
