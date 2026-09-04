import type { D1DatabaseLike, D1PreparedStatementLike } from '../d1';
import type {
  NewsletterOptIn,
  NewsletterRepository,
} from './record-newsletter-opt-in';

export const NEWSLETTER_SUBSCRIPTION_VERSION = 'crystal_updates@1';

const NEWSLETTER_INSERT =
  'INSERT INTO newsletter_subscriptions (email, source, subscription_version) VALUES (?, ?, ?) ON CONFLICT DO NOTHING';

export class NewsletterConfigurationError extends Error {
  constructor() {
    super('Newsletter database is not configured.');
    this.name = 'NewsletterConfigurationError';
  }
}

export function prepareNewsletterSubscription(
  database: D1DatabaseLike,
  optIn: NewsletterOptIn,
): D1PreparedStatementLike {
  return database
    .prepare(NEWSLETTER_INSERT)
    .bind(optIn.email, optIn.source, NEWSLETTER_SUBSCRIPTION_VERSION);
}

export function createD1NewsletterRepository(
  getDatabase: () => D1DatabaseLike | undefined,
): NewsletterRepository {
  return {
    async insert(optIn) {
      const database = getDatabase();
      if (!database) {
        throw new NewsletterConfigurationError();
      }

      const result = await prepareNewsletterSubscription(database, optIn).run();

      if (!result.success) {
        throw new Error('D1 newsletter insert failed.');
      }

      return result.meta.changes > 0 ? 'created' : 'already-subscribed';
    },
  };
}
