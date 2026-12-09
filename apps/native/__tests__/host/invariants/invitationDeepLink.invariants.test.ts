import fc from 'fast-check';
import { expect, it } from 'vitest';
import { parseRoute } from '@/navigation/routes';
import { invitationTarget } from '../../../src/host/invitationDeepLink';

it('all bounded recipient tokens survive the OS handoff into the actual product parser', () => {
  fc.assert(
    fc.property(fc.string({ minLength: 1, maxLength: 256 }), (token) => {
      const hash = `#${new URLSearchParams({ token })}`;
      const target = invitationTarget(
        `crystal-auth://invitations${hash}`,
        'crystal-auth',
      );
      expect(target).not.toBeNull();
      const address = new URL(target!, 'https://product.test');
      expect(
        parseRoute(address.pathname, address.search, address.hash),
      ).toEqual({ screen: 'invitation', token });
      expect(address.search).toBe('');
    }),
    { numRuns: 200, seed: 20261012 },
  );
});
