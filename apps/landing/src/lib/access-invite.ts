export const inviteTokenPattern = /^[A-Za-z0-9_-]{43}$/;

export type ReserveInviteResponse = { expiresAt: string };
export type RedeemInviteResponse = { status: 'accepted' };

export function isInviteReservation(
  value: unknown,
): value is ReserveInviteResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    'expiresAt' in value &&
    typeof value.expiresAt === 'string' &&
    Number.isFinite(Date.parse(value.expiresAt))
  );
}

export function isInviteAcceptance(
  value: unknown,
): value is RedeemInviteResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    value.status === 'accepted'
  );
}

export function inviteErrorCode(value: unknown): string | undefined {
  if (
    typeof value === 'object' &&
    value !== null &&
    'error' in value &&
    typeof value.error === 'string'
  ) {
    return value.error;
  }
}
