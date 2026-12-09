import { WorkspacePersistenceError } from '@repo/workspace';
import { messageForCode } from './messageForCode';

const STORAGE_MESSAGES = {
  QuotaExceededError:
    'This device has run out of storage space. Free some space and try again.',
  SecurityError:
    'Local storage is unavailable. Check your browser settings and try again.',
  InvalidStateError:
    'Local storage is unavailable. Check your browser settings and try again.',
} as const;

/** Translate browser-owned storage failures without displaying localized exception text. */
export function describeLocalStorageFailure(error: unknown): string | null {
  if (error instanceof WorkspacePersistenceError) {
    return (
      describeLocalStorageFailure(error.cause) ??
      'Could not read workspace data on this device. Check that local storage is available and try again.'
    );
  }
  if (!(error instanceof DOMException)) return null;
  return messageForCode(STORAGE_MESSAGES, error.name, null);
}
