import { expect, it } from 'vitest';
import {
  parseLocalLibraryIdentity,
  readRememberedLocalLibrary,
} from '@/features/auth/localLibraryIdentity';
const identity = {
  version: 1 as const,
  accountId: 'account-a',
  libraryId: 'library-a',
  verifiedAt: 123,
};
it('reads only a complete native-verified binding and never derives identity from a URL', async () => {
  const store = {
    read: async () => identity,
    remember: async () => {},
    forget: async () => {},
  };
  expect(
    await readRememberedLocalLibrary(store, new AbortController().signal),
  ).toEqual(identity);
  expect(
    await readRememberedLocalLibrary(
      { ...store, read: async () => null },
      new AbortController().signal,
    ),
  ).toBeNull();
  expect(() =>
    parseLocalLibraryIdentity({ ...identity, edition: 'full' }),
  ).toThrow();
  expect(() =>
    parseLocalLibraryIdentity({ ...identity, verifiedAt: NaN }),
  ).toThrow();
});
it('refuses a stale remembered identity after its acquiring owner is gone', async () => {
  const stop = new AbortController();
  const store = {
    read: async () => {
      stop.abort();
      return identity;
    },
    remember: async () => {},
    forget: async () => {},
  };
  await expect(
    readRememberedLocalLibrary(store, stop.signal),
  ).rejects.toMatchObject({ name: 'AbortError' });
});
