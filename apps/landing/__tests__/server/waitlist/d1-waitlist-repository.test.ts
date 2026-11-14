import { describe, expect, it, vi } from 'vitest';

import type { D1DatabaseLike, D1ResultLike } from '../../../src/server/d1';
import {
  createD1WaitlistRepository,
  WaitlistConfigurationError,
} from '../../../src/server/waitlist/d1-waitlist-repository';

function databaseReturning(
  result: D1ResultLike,
  batchResults: D1ResultLike[] = [result, result],
) {
  const run = vi.fn(async () => result);
  const statements: Array<{
    bind: ReturnType<typeof vi.fn>;
    run: typeof run;
  }> = [];
  const prepare = vi.fn(() => {
    const statement = {
      bind: vi.fn(),
      run,
    };
    statement.bind.mockReturnValue(statement);
    statements.push(statement);
    return statement;
  });
  const batch = vi.fn(async () => batchResults);
  const database: D1DatabaseLike = { batch, prepare };

  return { batch, database, prepare, run, statements };
}

describe('createD1WaitlistRepository', () => {
  it('reports missing runtime configuration when insert is called', async () => {
    const repository = createD1WaitlistRepository(() => undefined);

    await expect(
      repository.insert({
        email: 'designer@example.com',
        newsletterConsent: false,
      }),
    ).rejects.toBeInstanceOf(WaitlistConfigurationError);
  });

  it.each([
    [1, 'created'],
    [0, 'already-subscribed'],
  ] as const)('maps %i changed rows to %s', async (changes, expected) => {
    const { database, prepare, run, statements } = databaseReturning({
      success: true,
      meta: { changes },
    });
    const repository = createD1WaitlistRepository(() => database);

    await expect(
      repository.insert({
        email: 'designer@example.com',
        newsletterConsent: false,
      }),
    ).resolves.toBe(expected);
    expect(prepare).toHaveBeenCalledExactlyOnceWith(
      'INSERT OR IGNORE INTO waitlist_subscribers (email) VALUES (?)',
    );
    expect(statements[0]?.bind).toHaveBeenCalledExactlyOnceWith(
      'designer@example.com',
    );
    expect(run).toHaveBeenCalledOnce();
  });

  it('atomically inserts the waitlist and newsletter subscription after opt-in', async () => {
    const { batch, database, prepare, run, statements } = databaseReturning({
      success: true,
      meta: { changes: 1 },
    });
    const repository = createD1WaitlistRepository(() => database);

    await expect(
      repository.insert({
        email: 'designer@example.com',
        newsletterConsent: true,
      }),
    ).resolves.toBe('created');

    expect(prepare).toHaveBeenNthCalledWith(
      1,
      'INSERT OR IGNORE INTO waitlist_subscribers (email) VALUES (?)',
    );
    expect(prepare).toHaveBeenNthCalledWith(
      2,
      'INSERT INTO newsletter_subscriptions (email, source, subscription_version) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
    );
    expect(statements[0]?.bind).toHaveBeenCalledExactlyOnceWith(
      'designer@example.com',
    );
    expect(statements[1]?.bind).toHaveBeenCalledExactlyOnceWith(
      'designer@example.com',
      'landing_waitlist',
      'crystal_updates@1',
    );
    expect(batch).toHaveBeenCalledExactlyOnceWith(statements);
    expect(run).not.toHaveBeenCalled();
  });

  it('does not mistake an unsuccessful write for an existing subscription', async () => {
    const { database } = databaseReturning({
      success: false,
      meta: { changes: 0 },
    });
    const repository = createD1WaitlistRepository(() => database);

    await expect(
      repository.insert({
        email: 'designer@example.com',
        newsletterConsent: false,
      }),
    ).rejects.toThrow('D1 waitlist insert failed.');
  });

  it('does not report success when either batched write is unsuccessful', async () => {
    const successfulWrite: D1ResultLike = {
      success: true,
      meta: { changes: 1 },
    };
    const unsuccessfulWrite: D1ResultLike = {
      success: false,
      meta: { changes: 0 },
    };
    const { database } = databaseReturning(successfulWrite, [
      successfulWrite,
      unsuccessfulWrite,
    ]);
    const repository = createD1WaitlistRepository(() => database);

    await expect(
      repository.insert({
        email: 'designer@example.com',
        newsletterConsent: true,
      }),
    ).rejects.toThrow('D1 waitlist transaction failed.');
  });
});
