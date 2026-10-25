import {
  parseLocalLibraryIdentity,
  type LocalLibraryIdentityStore,
} from '@/platform/localLibraryIdentity';
export { parseLocalLibraryIdentity } from '@/platform/localLibraryIdentity';
export type {
  LocalLibraryIdentity,
  LocalLibraryIdentityStore,
} from '@/platform/localLibraryIdentity';
export async function readRememberedLocalLibrary(
  store: LocalLibraryIdentityStore,
  signal: AbortSignal,
  expectedAccountId?: string,
) {
  signal.throwIfAborted();
  const raw = await store.read();
  signal.throwIfAborted();
  if (raw === null) return null;
  const identity = parseLocalLibraryIdentity(raw);
  if (
    expectedAccountId !== undefined &&
    identity.accountId !== expectedAccountId
  )
    return null;
  return identity;
}
