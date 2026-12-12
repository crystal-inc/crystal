import type { z } from 'zod';

/** Why a signup body was refused: its email alone, or a body the form never sends. */
export type SignupInputFailure = 'INVALID_EMAIL' | 'INVALID_REQUEST';

/**
 * `INVALID_EMAIL` only when every problem is the email itself; a missing or extra field, or a
 * mistyped one beside it, is `INVALID_REQUEST`. The landing's forms always send a well-formed
 * body, so only a script or a bot ever sees the second.
 */
export function signupInputFailure(error: z.ZodError): SignupInputFailure {
  return error.issues.every(
    (issue) => issue.path.length > 0 && issue.path[0] === 'email',
  )
    ? 'INVALID_EMAIL'
    : 'INVALID_REQUEST';
}
