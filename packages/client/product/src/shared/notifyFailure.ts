import { notify, type ToastOptions } from '@repo/ui-kit/feedback/notify';
import { describeFailure } from './describeFailure';

const FAILURE_TOAST_MS = 10_000;

export function notifyRetryableFailure(
  message: string,
  options: Pick<ToastOptions, 'id' | 'placement' | 'button'>,
) {
  return notify(message, {
    ...options,
    severity: 'error',
    durationMs: FAILURE_TOAST_MS,
    dismissible: true,
  });
}

/**
 * Features own their copy; unexpected browser/transport diagnostics stay in logs. Under a `group`
 * the same reason is shown once, however many things failed for it.
 */
export function notifyFailure(
  error: unknown,
  fallback: string,
  group?: string,
): void {
  const message = describeFailure(error, fallback);
  notify(message, {
    severity: 'error',
    durationMs: FAILURE_TOAST_MS,
    ...(group ? { id: `${group}:${message}` } : {}),
  });
}
