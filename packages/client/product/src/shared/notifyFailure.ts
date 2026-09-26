import { notify } from '@repo/ui-kit/feedback/notify';

// Long enough to read a sentence that names the cause.
const FAILURE_TOAST_MS = 10_000;

/**
 * Report a failed user action in an error toast, showing the error's own
 * message when it has one and `fallback` otherwise.
 */
export function notifyFailure(error: unknown, fallback: string): void {
  const message =
    error instanceof Error && error.message.length > 0 ? error.message : fallback;
  notify(message, { error: true, durationMs: FAILURE_TOAST_MS });
}
