import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockedFunction,
} from 'vitest';

import {
  subscribeToWaitlist,
  type WaitlistRepository,
} from '../../../src/server/waitlist/subscribe-to-waitlist';

describe('subscribeToWaitlist', () => {
  let insert: MockedFunction<WaitlistRepository['insert']>;
  let repository: WaitlistRepository;

  beforeEach(() => {
    insert = vi.fn<WaitlistRepository['insert']>();
    repository = { insert };
  });

  it('normalizes a valid email before inserting it', async () => {
    insert.mockResolvedValue('created');

    await expect(
      subscribeToWaitlist({ email: '  Designer@Example.COM  ' }, repository),
    ).resolves.toEqual({ ok: true, status: 'created' });
    expect(insert).toHaveBeenCalledExactlyOnceWith({
      email: 'designer@example.com',
      newsletterConsent: false,
    });
  });

  it('forwards an explicit newsletter opt-in with the normalized email', async () => {
    insert.mockResolvedValue('created');

    await expect(
      subscribeToWaitlist(
        {
          email: '  Designer@Example.COM  ',
          newsletterConsent: true,
        },
        repository,
      ),
    ).resolves.toEqual({ ok: true, status: 'created' });
    expect(insert).toHaveBeenCalledExactlyOnceWith({
      email: 'designer@example.com',
      newsletterConsent: true,
    });
  });

  it('accepts an explicit newsletter opt-out', async () => {
    insert.mockResolvedValue('created');

    await expect(
      subscribeToWaitlist(
        {
          email: 'designer@example.com',
          newsletterConsent: false,
        },
        repository,
      ),
    ).resolves.toEqual({ ok: true, status: 'created' });
    expect(insert).toHaveBeenCalledExactlyOnceWith({
      email: 'designer@example.com',
      newsletterConsent: false,
    });
  });

  it('returns the idempotent repository outcome', async () => {
    insert.mockResolvedValue('already-subscribed');

    await expect(
      subscribeToWaitlist({ email: 'designer@example.com' }, repository),
    ).resolves.toEqual({ ok: true, status: 'already-subscribed' });
  });

  it.each([
    undefined,
    null,
    {},
    { email: 42 },
    { email: '' },
    { email: 'not-an-email' },
    { email: `${'a'.repeat(245)}@example.com` },
    { email: 'designer@example.com', newsletterConsent: 'true' },
    { email: 'designer@example.com', newsletterConsent: 1 },
    { email: 'designer@example.com', role: 'admin' },
  ])('rejects invalid input %# without reaching persistence', async (input) => {
    await expect(subscribeToWaitlist(input, repository)).resolves.toEqual({
      ok: false,
      code: 'INVALID_EMAIL',
    });
    expect(insert).not.toHaveBeenCalled();
  });
});
