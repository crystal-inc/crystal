import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  localMcpHostAuthorizationSchema,
  localMcpHostScopeSchema,
} from '@repo/api-contracts/mcp-host/authority';
import {
  signLocalHostAuthorization,
  verifyLocalHostAuthorization,
} from '../src/localHostAuthorization';

const binding = {
  relayId: randomUUID(),
  hostId: randomUUID(),
  relayOrigin: 'http://127.0.0.1:23589',
};
const scope = {
  userId: 'user',
  sessionId: 'session',
  libraryId: 'library',
  documentId: 'document',
};
it('authenticates only exact bounded native claims with this installation key', () => {
  const now = Date.now();
  const proof = signLocalHostAuthorization(
    'installation',
    binding,
    scope,
    now + 60_000,
  );
  expect(
    verifyLocalHostAuthorization('installation', proof, binding, now),
  ).toEqual(proof.claims);
  expect(proof.proof).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(() =>
    verifyLocalHostAuthorization('other', proof, binding, now),
  ).toThrow();
  for (const field of ['relayId', 'hostId', 'relayOrigin'] as const) {
    const changed = {
      ...proof,
      claims: {
        ...proof.claims,
        binding: {
          ...binding,
          [field]:
            field === 'relayOrigin' ? 'http://127.0.0.1:9' : randomUUID(),
        },
      },
    };
    expect(() =>
      verifyLocalHostAuthorization('installation', changed, binding, now),
    ).toThrow();
  }
  for (const field of [
    'userId',
    'sessionId',
    'libraryId',
    'documentId',
  ] as const) {
    const changed = {
      ...proof,
      claims: { ...proof.claims, scope: { ...scope, [field]: 'other' } },
    };
    expect(() =>
      verifyLocalHostAuthorization('installation', changed, binding, now),
    ).toThrow();
  }
  expect(() =>
    verifyLocalHostAuthorization(
      'installation',
      { ...proof, claims: { ...proof.claims, expiresAt: now + 1 } },
      binding,
      now,
    ),
  ).toThrow();
  expect(() =>
    verifyLocalHostAuthorization('installation', proof, binding, now + 60_000),
  ).toThrow();
  expect(() =>
    verifyLocalHostAuthorization('installation', proof, binding, now - 120_000),
  ).toThrow();
  for (const expiry of [now - 1, now + 130_000, NaN, Infinity])
    expect(() =>
      signLocalHostAuthorization('installation', binding, scope, expiry),
    ).toThrow();
});
it('contracts reject unknown fields, public bypasses and oversized scope', () => {
  const proof = signLocalHostAuthorization(
    'installation',
    binding,
    scope,
    Date.now() + 60_000,
  );
  for (const value of [
    { kind: 'local' },
    { ...proof, local: true },
    { ...proof, claims: { ...proof.claims, extra: true } },
    {
      ...proof,
      claims: { ...proof.claims, binding: { ...binding, extra: true } },
    },
  ])
    expect(localMcpHostAuthorizationSchema.safeParse(value).success).toBe(
      false,
    );
  for (const value of ['', 'x'.repeat(513)])
    expect(
      localMcpHostScopeSchema.safeParse({ ...scope, userId: value }).success,
    ).toBe(false);
});

it('admits a library-only scope (no file open) that never stands for a file', () => {
  const now = Date.now();
  const { documentId: _file, ...library } = scope;
  const proof = signLocalHostAuthorization(
    'installation',
    binding,
    library,
    now + 60_000,
  );
  expect('documentId' in proof.claims.scope).toBe(false);
  expect(
    verifyLocalHostAuthorization('installation', proof, binding, now),
  ).toEqual(proof.claims);
  // Naming a file in a library-only proof, or dropping it from a file's, breaks the proof.
  const widened = {
    ...proof,
    claims: { ...proof.claims, scope: { ...library, documentId: 'document' } },
  };
  expect(() =>
    verifyLocalHostAuthorization('installation', widened, binding, now),
  ).toThrow();
  const file = signLocalHostAuthorization(
    'installation',
    binding,
    scope,
    now + 60_000,
  );
  const narrowed = { ...file, claims: { ...file.claims, scope: library } };
  expect(() =>
    verifyLocalHostAuthorization('installation', narrowed, binding, now),
  ).toThrow();
});
