import { z } from 'zod';

const newsletterInputSchema = z
  .object({
    email: z.string().trim().toLowerCase().max(254).email(),
  })
  .strict();

export const NEWSLETTER_SOURCES = [
  'landing_newsletter',
  'landing_waitlist',
] as const;

export type NewsletterSource = (typeof NEWSLETTER_SOURCES)[number];
export type NewsletterInsertOutcome = 'created' | 'already-subscribed';

export interface NewsletterOptIn {
  readonly email: string;
  readonly source: NewsletterSource;
}

export interface NewsletterRepository {
  insert(optIn: NewsletterOptIn): Promise<NewsletterInsertOutcome>;
}

export type RecordNewsletterOptInResult =
  | { readonly ok: true; readonly status: NewsletterInsertOutcome }
  | { readonly ok: false; readonly code: 'INVALID_EMAIL' };

export async function recordNewsletterOptIn(
  input: unknown,
  source: NewsletterSource,
  repository: NewsletterRepository,
): Promise<RecordNewsletterOptInResult> {
  const parsed = newsletterInputSchema.safeParse(input);

  if (!parsed.success) {
    return { ok: false, code: 'INVALID_EMAIL' };
  }

  return {
    ok: true,
    status: await repository.insert({ ...parsed.data, source }),
  };
}
