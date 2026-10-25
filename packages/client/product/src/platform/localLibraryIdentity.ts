/** A native-protected local file binding; never a server session or product grant. */
export interface LocalLibraryIdentity {
  readonly version: 1;
  readonly accountId: string;
  readonly libraryId: string;
  readonly verifiedAt: number;
}
export interface LocalLibraryIdentityStore {
  read(): Promise<LocalLibraryIdentity | null>;
  remember(identity: LocalLibraryIdentity): Promise<void>;
  forget(): Promise<void>;
}
export function parseLocalLibraryIdentity(
  value: unknown,
): LocalLibraryIdentity {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('INVALID_LOCAL_IDENTITY');
  const record = value as Record<string, unknown>;
  const keys = ['version', 'accountId', 'libraryId', 'verifiedAt'];
  if (
    Object.keys(record).length !== keys.length ||
    Object.keys(record).some((key) => !keys.includes(key)) ||
    record.version !== 1 ||
    typeof record.accountId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(record.accountId) ||
    typeof record.libraryId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(record.libraryId) ||
    typeof record.verifiedAt !== 'number' ||
    !Number.isSafeInteger(record.verifiedAt) ||
    record.verifiedAt < 0
  )
    throw new Error('INVALID_LOCAL_IDENTITY');
  return Object.freeze({
    version: 1,
    accountId: record.accountId,
    libraryId: record.libraryId,
    verifiedAt: record.verifiedAt,
  });
}
