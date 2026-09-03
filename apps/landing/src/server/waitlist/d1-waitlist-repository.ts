import type { WaitlistRepository } from './subscribe-to-waitlist';

export interface D1ResultLike {
  readonly success: boolean;
  readonly meta: {
    readonly changes: number;
  };
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): {
    run(): Promise<D1ResultLike>;
  };
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

export class WaitlistConfigurationError extends Error {
  constructor() {
    super('Waitlist database is not configured.');
    this.name = 'WaitlistConfigurationError';
  }
}

export function createD1WaitlistRepository(
  getDatabase: () => D1DatabaseLike | undefined,
): WaitlistRepository {
  return {
    async insert(email) {
      const database = getDatabase();
      if (!database) {
        throw new WaitlistConfigurationError();
      }

      const result = await database
        .prepare('INSERT OR IGNORE INTO waitlist_subscribers (email) VALUES (?)')
        .bind(email)
        .run();

      if (!result.success) {
        throw new Error('D1 waitlist insert failed.');
      }

      return result.meta.changes > 0 ? 'created' : 'already-subscribed';
    },
  };
}
