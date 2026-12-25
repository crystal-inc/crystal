import type { ProductComposition } from '@repo/product/composition';
import { expect, it, vi } from 'vitest';
import { DEV_ACCOUNT, withDevAccount } from '../../src/dev/devAccount';

vi.mock('../../src/productComposition', () => ({
  createNativeServices: () => () => ({}),
}));

it('signs out to the sign-in screen and back in to the same account', async () => {
  const { session, api } = withDevAccount({
    screens: {},
    auth: { session: {}, api: {} },
    createServices: () => ({}),
  } as unknown as ProductComposition).auth;
  const changed = vi.fn();
  const unsubscribe = session.subscribe(changed);
  expect(session.getSnapshot().status).toBe('authenticated');

  await session.signOut();
  expect(session.getSnapshot()).toEqual({ status: 'unauthenticated' });
  expect(changed).toHaveBeenCalledTimes(1);

  const signedIn = await api.signIn({ email: 'any@one.example', password: '' });
  expect(signedIn.ok).toBe(true);
  await session.establish(signedIn.ok ? signedIn.issued : undefined);
  expect(session.getSnapshot()).toMatchObject({
    status: 'authenticated',
    principal: { userId: DEV_ACCOUNT.userId },
  });
  expect(changed).toHaveBeenCalledTimes(2);

  unsubscribe();
  await session.signOut();
  expect(changed).toHaveBeenCalledTimes(2);
});
