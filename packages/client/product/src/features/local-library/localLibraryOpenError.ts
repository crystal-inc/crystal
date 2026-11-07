import type { WorkspaceOrigin } from '@repo/workspace';
export class LocalLibraryOpenError extends Error {
  readonly origin: Extract<WorkspaceOrigin, { kind: 'local' }>;
  constructor(
    origin: Extract<WorkspaceOrigin, { kind: 'local' }>,
    cause: unknown,
  ) {
    super('This local library could not be opened.', { cause });
    this.origin = origin;
  }
}

/**
 * The library an address names belongs to ANOTHER account on this device — an address kept from
 * before switching accounts, or a link from someone else's library. Nothing is wrong with either
 * library, so this is never the recovery screen: the signed-in account's own library opens instead.
 */
export class ForeignLocalLibraryError extends Error {
  constructor(cause: unknown) {
    super('This local library belongs to another account.', { cause });
  }
}

/** The native library host's answer when a library is not the requesting account's. */
export function isForeignLibraryFailure(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'FOREIGN_LIBRARY'
  );
}

/** Whether a failure, however it was wrapped on the way up, comes from another account's library. */
export function isForeignLibraryError(error: unknown): boolean {
  for (let current = error, depth = 0; current && depth < 8; depth++) {
    if (
      current instanceof ForeignLocalLibraryError ||
      isForeignLibraryFailure(current)
    )
      return true;
    current =
      typeof current === 'object'
        ? (current as { cause?: unknown }).cause
        : undefined;
  }
  return false;
}
