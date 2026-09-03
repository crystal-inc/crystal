import { z } from 'zod';

const waitlistInputSchema = z
  .object({
    email: z.string().trim().toLowerCase().max(254).email(),
  })
  .strict();

export type WaitlistInsertOutcome = 'created' | 'already-subscribed';

export interface WaitlistRepository {
  insert(email: string): Promise<WaitlistInsertOutcome>;
}

export type SubscribeToWaitlistResult =
  | { readonly ok: true; readonly status: WaitlistInsertOutcome }
  | { readonly ok: false; readonly code: 'INVALID_EMAIL' };

export async function subscribeToWaitlist(
  input: unknown,
  repository: WaitlistRepository,
): Promise<SubscribeToWaitlistResult> {
  const parsed = waitlistInputSchema.safeParse(input);

  if (!parsed.success) {
    return { ok: false, code: 'INVALID_EMAIL' };
  }

  return {
    ok: true,
    status: await repository.insert(parsed.data.email),
  };
}
