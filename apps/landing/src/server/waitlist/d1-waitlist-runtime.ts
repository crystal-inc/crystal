import { env } from 'cloudflare:workers';

import type { D1DatabaseLike } from '../d1';
import { createD1WaitlistRepository } from './d1-waitlist-repository';

interface WaitlistBindings {
  readonly WAITLIST_DB?: D1DatabaseLike;
}

const bindings = env as unknown as WaitlistBindings;

export const d1WaitlistRepository = createD1WaitlistRepository(
  () => bindings.WAITLIST_DB,
);
