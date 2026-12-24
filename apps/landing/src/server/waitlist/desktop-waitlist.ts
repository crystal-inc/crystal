import type { Locale } from '../../i18n/locales';
import type { SignupSystem } from '../../lib/visitor-client';

/** The part of Cloudflare's D1 the waitlist uses. */
export type WaitlistDatabase = {
  prepare(query: string): {
    bind(...values: (string | null)[]): {
      run(): Promise<{ success: boolean; meta: { changes: number } }>;
    };
  };
};

export type WaitlistArch = 'x64' | 'arm64';

export type DesktopSignup = {
  /** Trimmed and in lower case: one person is one row. */
  readonly email: string;
  /** What they joined from: a Mac or a phone too. */
  readonly os: SignupSystem;
  readonly arch?: WaitlistArch;
  readonly locale: Locale;
};

const INSERT = `INSERT INTO desktop_waitlist (email, os, arch, locale)
VALUES (?, ?, ?, ?) ON CONFLICT (email) DO NOTHING`;

/**
 * Someone who joined from a Mac or a phone may come back on their computer, or
 * in a browser that tells the processor. A known Windows or Linux stays.
 */
const COMPLETE = `UPDATE desktop_waitlist SET os = ?1, arch = ?2
WHERE email = ?3 AND (
  os IS NULL
  OR (os = ?1 AND arch IS NULL)
  OR (?1 IN ('windows', 'linux') AND os NOT IN ('windows', 'linux'))
)`;

/** Saves a signup; a repeated one keeps its row and adds only what it lacked. */
export async function saveDesktopSignup(
  database: WaitlistDatabase,
  { email, os, arch, locale }: DesktopSignup,
): Promise<'created' | 'existing'> {
  const run = async (query: string, ...values: (string | null)[]) => {
    const result = await database
      .prepare(query)
      .bind(...values)
      .run();
    if (!result.success) throw new Error('The waitlist write failed.');
    return result.meta.changes;
  };

  if (await run(INSERT, email, os, arch ?? null, locale)) return 'created';
  await run(COMPLETE, os, arch ?? null, email);
  return 'existing';
}
