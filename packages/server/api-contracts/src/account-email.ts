import { z } from 'zod';

export const ACCOUNT_EMAIL_MAX_LENGTH = 320;

/**
 * An email address an account can have: the server's own rule (3 to 320 characters, one `@`, no
 * whitespace). Zod's `.email()` is stricter, so it rejects addresses the server stores, and an
 * output carrying one would fail validation for every member listed beside it.
 */
export const accountEmailSchema = z
  .string()
  .trim()
  .min(3)
  .max(ACCOUNT_EMAIL_MAX_LENGTH)
  .regex(/^[^@\s]+@[^@\s]+$/);
