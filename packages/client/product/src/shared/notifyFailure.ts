import { notify, type ToastOptions } from '@repo/ui-kit/feedback/notify';
import { describeLocalStorageFailure } from './describeLocalStorageFailure';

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

/** Features own their copy; unexpected browser/transport diagnostics stay in logs. */
export function notifyFailure(error: unknown, fallback: string): void {
  const message =
    userMessage(error) ?? describeLocalStorageFailure(error) ?? fallback;
  notify(message, { severity: 'error', durationMs: FAILURE_TOAST_MS });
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
