import { describe, expect, it, vi } from 'vitest';

import {
  createD1WaitlistRepository,
  WaitlistConfigurationError,
  type D1DatabaseLike,
  type D1ResultLike,
} from '../d1-waitlist-repository';

function databaseReturning(result: D1ResultLike) {
  const run = vi.fn(async () => result);
  const bind = vi.fn(() => ({ run }));
  const prepare = vi.fn(() => ({ bind }));
  const database: D1DatabaseLike = { prepare };

  return { database, prepare, bind, run };
}

describe('createD1WaitlistRepository', () => {
  it('reports missing runtime configuration when insert is called', async () => {
    const repository = createD1WaitlistRepository(() => undefined);

    await expect(repository.insert('designer@example.com')).rejects.toBeInstanceOf(
      WaitlistConfigurationError,
    );
  });

  it.each([
    [1, 'created'],
    [0, 'already-subscribed'],
  ] as const)('maps %i changed rows to %s', async (changes, expected) => {
    const { database, prepare, bind, run } = databaseReturning({
      success: true,
      meta: { changes },
    });
    const repository = createD1WaitlistRepository(() => database);

    await expect(repository.insert('designer@example.com')).resolves.toBe(expected);
    expect(prepare).toHaveBeenCalledExactlyOnceWith(
      'INSERT OR IGNORE INTO waitlist_subscribers (email) VALUES (?)',
    );
    expect(bind).toHaveBeenCalledExactlyOnceWith('designer@example.com');
    expect(run).toHaveBeenCalledOnce();
  });

  it('does not mistake an unsuccessful write for an existing subscription', async () => {
    const { database } = databaseReturning({
      success: false,
      meta: { changes: 0 },
    });
    const repository = createD1WaitlistRepository(() => database);

    await expect(repository.insert('designer@example.com')).rejects.toThrow(
      'D1 waitlist insert failed.',
    );
  });
});
