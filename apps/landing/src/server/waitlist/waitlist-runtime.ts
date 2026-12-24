import { env } from 'cloudflare:workers';
import type { WaitlistDatabase } from './desktop-waitlist';

type WaitlistLimiter = {
  limit(options: { key: string }): Promise<{ success: boolean }>;
};

/** The database and the per-address limit, bound in cloudflare.config.ts. */
export function waitlistBindings():
  { database: WaitlistDatabase; limiter: WaitlistLimiter } | undefined {
  const { WAITLIST_DB: database, WAITLIST_LIMITER: limiter } = env as {
    WAITLIST_DB?: WaitlistDatabase;
    WAITLIST_LIMITER?: WaitlistLimiter;
  };
  if (database && limiter) return { database, limiter };
}
