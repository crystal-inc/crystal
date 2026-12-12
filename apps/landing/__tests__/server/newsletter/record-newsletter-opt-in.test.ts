import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  recordNewsletterOptIn,
  type NewsletterRepository,
} from '../../../src/server/newsletter/record-newsletter-opt-in';

const insert = vi.fn<NewsletterRepository['insert']>();
const repository: NewsletterRepository = { insert };

beforeEach(() => {
  insert.mockReset();
});

describe('recordNewsletterOptIn', () => {
  it('normalizes the email and records the trusted server source', async () => {
    insert.mockResolvedValue('created');

    await expect(
      recordNewsletterOptIn(
        { email: '  Designer@Example.COM  ' },
        'landing_newsletter',
        repository,
      ),
    ).resolves.toEqual({ ok: true, status: 'created' });
    expect(insert).toHaveBeenCalledExactlyOnceWith({
      email: 'designer@example.com',
      source: 'landing_newsletter',
    });
  });

  it('preserves the idempotent repository outcome', async () => {
    insert.mockResolvedValue('already-subscribed');

    await expect(
      recordNewsletterOptIn(
        { email: 'designer@example.com' },
        'landing_newsletter',
        repository,
      ),
    ).resolves.toEqual({ ok: true, status: 'already-subscribed' });
  });

  it.each([
    [null, 'INVALID_REQUEST'],
    [{}, 'INVALID_EMAIL'],
    [{ email: 'not-an-email' }, 'INVALID_EMAIL'],
    [
      { email: 'designer@example.com', source: 'spoofed_by_client' },
      'INVALID_REQUEST',
    ],
  ])(
    'rejects invalid public input %# as %s without reaching persistence',
    async (input, code) => {
      await expect(
        recordNewsletterOptIn(input, 'landing_newsletter', repository),
      ).resolves.toEqual({ ok: false, code });
      expect(insert).not.toHaveBeenCalled();
    },
  );
});
