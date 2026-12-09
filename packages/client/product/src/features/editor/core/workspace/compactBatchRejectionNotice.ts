import { notify } from '@repo/ui-kit/feedback/notify';
import type { CompactBatchRejection } from './compactRealtimeClient';

/** What the user reads when the server refused one of their changes (compact documents). */
export function compactRejectionMessage(
  rejected: CompactBatchRejection,
): string {
  switch (rejected.rejection?.code ?? rejected.reason) {
    case 'deleted-parent':
    case 'deleted-entity':
    case 'missing-parent':
    case 'missing-entity':
      return 'A change was undone: someone else removed what it applied to.';
    case 'cycle':
      return 'A move was undone: it would have placed a layer inside itself.';
    case 'too-large':
      return 'A change was too large to save and was undone.';
    case 'forbidden':
      return 'You can no longer edit this file; your last change was undone.';
    default:
      return 'A change could not be saved and was undone.';
  }
}

/** The default `onBatchRejected` of a compact realtime client: one error toast per refusal. */
export function notifyCompactBatchRejected(
  rejected: CompactBatchRejection,
): void {
  notify(compactRejectionMessage(rejected), { severity: 'error' });
}
