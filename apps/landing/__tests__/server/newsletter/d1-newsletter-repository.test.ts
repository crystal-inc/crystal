import { describe, expect, it, vi } from 'vitest';

import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
  D1ResultLike,
} from '../../../src/server/d1';
import {
  createD1NewsletterRepository,
  NewsletterConfigurationError,
} from '../../../src/server/newsletter/d1-newsletter-repository';

function databaseReturning(result: D1ResultLike) {
  const run = vi.fn(async () => result);
  const statement: D1PreparedStatementLike = {
    bind: vi.fn(),
    run,
  };
  vi.mocked(statement.bind).mockReturnValue(statement);
  const prepare = vi.fn(() => statement);
  const batch = vi.fn();
  const database: D1DatabaseLike = { batch, prepare };

  return { database, prepare, run, statement };
}

describe('createD1NewsletterRepository', () => {
  it('reports missing runtime configuration when insert is called', async () => {
    const repository = createD1NewsletterRepository(() => undefined);

    await expect(
      repository.insert({
        email: 'designer@example.com',
        source: 'landing_newsletter',
      }),
    ).rejects.toBeInstanceOf(NewsletterConfigurationError);
  });

  it.each([
    [1, 'created'],
    [0, 'already-subscribed'],
  ] as const)('maps %i changed rows to %s', async (changes, expected) => {
    const { database, prepare, run, statement } = databaseReturning({
      success: true,
      meta: { changes },
    });
    const repository = createD1NewsletterRepository(() => database);

    await expect(
      repository.insert({
        email: 'designer@example.com',
        source: 'landing_newsletter',
      }),
    ).resolves.toBe(expected);
    expect(prepare).toHaveBeenCalledExactlyOnceWith(
      'INSERT INTO newsletter_subscriptions (email, source, subscription_version) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
    );
    expect(statement.bind).toHaveBeenCalledExactlyOnceWith(
      'designer@example.com',
      'landing_newsletter',
      'crystal_updates@1',
    );
    expect(run).toHaveBeenCalledOnce();
  });

  it('does not mistake an unsuccessful write for an existing subscription', async () => {
    const { database } = databaseReturning({
      success: false,
      meta: { changes: 0 },
    });
    const repository = createD1NewsletterRepository(() => database);

    await expect(
      repository.insert({
        email: 'designer@example.com',
        source: 'landing_newsletter',
      }),
    ).rejects.toThrow('D1 newsletter insert failed.');
  });
});
