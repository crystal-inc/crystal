import { AtomicError } from '@repo/workspace';
import { describeLocalStorageFailure } from './describeLocalStorageFailure';

/** Only display product-owned messages, never parser diagnostics or file paths. */
export function describeFailure(error: unknown, fallback: string): string {
  const cause = error instanceof AtomicError ? error.cause : error;
  return userMessage(cause) ?? describeLocalStorageFailure(cause) ?? fallback;
}

function userMessage(error: unknown): string | null {
  if (
    typeof error !== 'object' ||
    error === null ||
    !Object.hasOwn(error, 'userMessage')
  )
    return null;
  const message = Reflect.get(error, 'userMessage');
  return typeof message === 'string' && message.trim() ? message : null;
}
