import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { describe, expect, it } from 'vitest';

function migration(filename: string): string {
  return readFileSync(
    resolve(process.cwd(), 'db/migrations', filename),
    'utf8',
  );
}

describe('newsletter migrations', () => {
  it('creates independent storage without copying waitlist emails', () => {
    const database = new DatabaseSync(':memory:');

    try {
      database.exec(migration('001_create_waitlist_subscribers.sql'));
      database
        .prepare('INSERT INTO waitlist_subscribers (email) VALUES (?)')
        .run('friend@example.com');

      database.exec(migration('002_create_newsletter_subscriptions.sql'));

      expect(
        database
          .prepare('SELECT COUNT(*) AS count FROM waitlist_subscribers')
          .get(),
      ).toEqual({ count: 1 });
      expect(
        database
          .prepare('SELECT COUNT(*) AS count FROM newsletter_subscriptions')
          .get(),
      ).toEqual({ count: 0 });
      expect(
        database
          .prepare(
            "INSERT INTO newsletter_subscriptions (email, source, subscription_version) VALUES (?, 'landing_waitlist', 'crystal_updates@1') RETURNING email, source, subscription_version, started_at, ended_at, end_reason",
          )
          .get('subscriber@example.com'),
      ).toEqual({
        email: 'subscriber@example.com',
        source: 'landing_waitlist',
        subscription_version: 'crystal_updates@1',
        started_at: expect.stringMatching(
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
        ),
        ended_at: null,
        end_reason: null,
      });
    } finally {
      database.close();
    }
  });

  it('allows only one active subscription per email', () => {
    const database = new DatabaseSync(':memory:');

    try {
      database.exec(migration('001_create_waitlist_subscribers.sql'));
      database.exec(migration('002_create_newsletter_subscriptions.sql'));
      const insert = database.prepare(
        "INSERT INTO newsletter_subscriptions (email, source, subscription_version) VALUES (?, 'landing_waitlist', 'crystal_updates@1')",
      );

      insert.run('designer@example.com');
      expect(() => insert.run('DESIGNER@example.com')).toThrow(
        /UNIQUE constraint failed/,
      );

      database
        .prepare(
          "UPDATE newsletter_subscriptions SET ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), end_reason = 'withdrawn' WHERE email = ? AND ended_at IS NULL",
        )
        .run('designer@example.com');
      expect(() => insert.run('designer@example.com')).not.toThrow();
    } finally {
      database.close();
    }
  });
});
