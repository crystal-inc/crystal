import { describe, expect, it } from 'vitest';
import { accountEmailSchema } from './account-email';
import { teamMemberSchema } from './teams/types';

describe('accountEmailSchema', () => {
  it.each(['ada@example.com', 'ada@localhost', 'a@b', 'ada+tag@sub.example'])(
    'accepts %s, as the server does',
    (email) => {
      expect(accountEmailSchema.parse(email)).toBe(email);
    },
  );

  it.each([
    '',
    'ab',
    'no-at-sign',
    'a@b@c',
    'a b@c.d',
    'a@b\nc',
    `a@${'b'.repeat(319)}`,
  ])('rejects %j', (email) => {
    expect(accountEmailSchema.safeParse(email).success).toBe(false);
  });

  it('keeps a member list readable when one member has an address Zod .email() refuses', () => {
    expect(
      teamMemberSchema.safeParse({
        userId: 'user-1',
        displayName: null,
        avatar: null,
        email: 'ops@intranet',
        role: 'member',
        contentAccess: 'view',
        joinedAt: 1,
      }).success,
    ).toBe(true);
  });
});
