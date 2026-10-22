import { it } from '@fast-check/vitest';
import fc from 'fast-check';
import { expect } from 'vitest';
import { parseLocalLibraryIdentity } from '@/features/auth/localLibraryIdentity';
it.prop([fc.uuid(), fc.uuid(), fc.nat({ max: Number.MAX_SAFE_INTEGER })])(
  'roundtrips minimal identity without creating server authority',
  (accountId, libraryId, verifiedAt) => {
    const value = { version: 1, accountId, libraryId, verifiedAt };
    expect(
      parseLocalLibraryIdentity(JSON.parse(JSON.stringify(value))),
    ).toEqual(value);
  },
);
it.prop([
  fc.constantFrom(
    'authorization',
    'refreshToken',
    'edition',
    'sessionId',
    'roles',
  ),
  fc.jsonValue(),
])('refuses stored session or product-grant fields', (field, value) => {
  expect(() =>
    parseLocalLibraryIdentity({
      version: 1,
      accountId: 'account',
      libraryId: 'library',
      verifiedAt: 1,
      [field]: value,
    }),
  ).toThrow();
});
