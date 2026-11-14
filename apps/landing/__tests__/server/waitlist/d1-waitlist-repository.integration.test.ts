import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DatabaseSync,
  type SQLInputValue,
  type StatementSync,
} from 'node:sqlite';

import { describe, expect, it } from 'vitest';

import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
  D1ResultLike,
} from '../../../src/server/d1';
import { createD1WaitlistRepository } from '../../../src/server/waitlist/d1-waitlist-repository';

function migration(filename: string): string {
  return readFileSync(
    resolve(process.cwd(), 'db/migrations', filename),
    'utf8',
  );
}

class SqliteD1Statement implements D1PreparedStatementLike {
  private values: SQLInputValue[] = [];

  constructor(private readonly statement: StatementSync) {}

  bind(...values: unknown[]): D1PreparedStatementLike {
    this.values = values.map((value) => {
      if (
        value === null ||
        ['bigint', 'number', 'string'].includes(typeof value) ||
        ArrayBuffer.isView(value)
      ) {
        return value as SQLInputValue;
      }

      throw new TypeError('Unsupported SQLite binding in test adapter.');
    });
    return this;
  }

  async run(): Promise<D1ResultLike> {
    const result = this.statement.run(...this.values);
    return { success: true, meta: { changes: Number(result.changes) } };
  }
}

class SqliteD1Database implements D1DatabaseLike {
  readonly sqlite = new DatabaseSync(':memory:');

  async batch(statements: D1PreparedStatementLike[]): Promise<D1ResultLike[]> {
    this.sqlite.exec('BEGIN');

    try {
      const results: D1ResultLike[] = [];
      for (const statement of statements) results.push(await statement.run());
      this.sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      this.sqlite.exec('ROLLBACK');
      throw error;
    }
  }

  prepare(query: string): D1PreparedStatementLike {
    return new SqliteD1Statement(this.sqlite.prepare(query));
  }
}

function createHarness() {
  const database = new SqliteD1Database();
  database.sqlite.exec(migration('001_create_waitlist_subscribers.sql'));
  database.sqlite.exec(migration('002_create_newsletter_subscriptions.sql'));

  return {
    database,
    repository: createD1WaitlistRepository(() => database),
  };
}

describe('D1 waitlist persistence against SQLite', () => {
  it('commits the waitlist entry and newsletter subscription together', async () => {
    const { database, repository } = createHarness();

    try {
      await expect(
        repository.insert({
          email: 'designer@example.com',
          newsletterConsent: true,
        }),
      ).resolves.toBe('created');

      expect(
        database.sqlite
          .prepare('SELECT email FROM waitlist_subscribers WHERE email = ?')
          .get('designer@example.com'),
      ).toEqual({ email: 'designer@example.com' });
      expect(
        database.sqlite
          .prepare(
            'SELECT email, source, subscription_version FROM newsletter_subscriptions WHERE ended_at IS NULL',
          )
          .get(),
      ).toEqual({
        email: 'designer@example.com',
        source: 'landing_waitlist',
        subscription_version: 'crystal_updates@1',
      });
    } finally {
      database.sqlite.close();
    }
  });

  it('treats a case-insensitive active newsletter duplicate as a no-op', async () => {
    const { database, repository } = createHarness();

    try {
      await repository.insert({
        email: 'designer@example.com',
        newsletterConsent: true,
      });
      await expect(
        repository.insert({
          email: 'DESIGNER@example.com',
          newsletterConsent: true,
        }),
      ).resolves.toBe('created');

      expect(
        database.sqlite
          .prepare(
            'SELECT COUNT(*) AS count FROM newsletter_subscriptions WHERE ended_at IS NULL',
          )
          .get(),
      ).toEqual({ count: 1 });
    } finally {
      database.sqlite.close();
    }
  });

  it('rolls back the waitlist entry when the newsletter write fails', async () => {
    const { database, repository } = createHarness();

    try {
      database.sqlite.exec(`
        CREATE TRIGGER fail_newsletter_insert
        BEFORE INSERT ON newsletter_subscriptions
        BEGIN
          SELECT RAISE(ABORT, 'forced newsletter failure');
        END;
      `);

      await expect(
        repository.insert({
          email: 'rollback@example.com',
          newsletterConsent: true,
        }),
      ).rejects.toThrow();

      expect(
        database.sqlite
          .prepare('SELECT email FROM waitlist_subscribers WHERE email = ?')
          .get('rollback@example.com'),
      ).toBeUndefined();
    } finally {
      database.sqlite.close();
    }
  });
});
