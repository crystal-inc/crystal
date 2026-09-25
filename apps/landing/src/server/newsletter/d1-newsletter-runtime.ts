import { env } from 'cloudflare:workers';

import type { D1DatabaseLike } from '../d1';
import { createD1NewsletterRepository } from './d1-newsletter-repository';

interface NewsletterBindings {
  readonly WAITLIST_DB?: D1DatabaseLike;
}

const bindings = env as unknown as NewsletterBindings;

export const d1NewsletterRepository = createD1NewsletterRepository(
  () => bindings.WAITLIST_DB,
);
