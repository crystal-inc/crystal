import type { WaitlistRepository } from './subscribe-to-waitlist';

export interface D1ResultLike {
  readonly success: boolean;
  readonly meta: {
    readonly changes: number;
  };
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  run(): Promise<D1ResultLike>;
}

export interface D1DatabaseLike {
  batch(statements: D1PreparedStatementLike[]): Promise<D1ResultLike[]>;
  prepare(query: string): D1PreparedStatementLike;
}

const NEWSLETTER_SOURCE = 'landing_waitlist';
const NEWSLETTER_SUBSCRIPTION_VERSION = 'crystal_updates@1';
const WAITLIST_INSERT =
  'INSERT OR IGNORE INTO waitlist_subscribers (email) VALUES (?)';
const NEWSLETTER_INSERT =
  'INSERT INTO newsletter_subscriptions (email, source, subscription_version) VALUES (?, ?, ?) ON CONFLICT DO NOTHING';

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
    async insert({ email, newsletterConsent }) {
      const database = getDatabase();
      if (!database) {
        throw new WaitlistConfigurationError();
      }

      const waitlistInsert = database.prepare(WAITLIST_INSERT).bind(email);

      if (!newsletterConsent) {
        const result = await waitlistInsert.run();

        if (!result.success) {
          throw new Error('D1 waitlist insert failed.');
        }

        return result.meta.changes > 0 ? 'created' : 'already-subscribed';
      }

      const newsletterInsert = database
        .prepare(NEWSLETTER_INSERT)
        .bind(email, NEWSLETTER_SOURCE, NEWSLETTER_SUBSCRIPTION_VERSION);
      const results = await database.batch([waitlistInsert, newsletterInsert]);

      if (results.length !== 2 || results.some((result) => !result.success)) {
        throw new Error('D1 waitlist transaction failed.');
      }

      return results[0].meta.changes > 0 ? 'created' : 'already-subscribed';
    },
  };
}
