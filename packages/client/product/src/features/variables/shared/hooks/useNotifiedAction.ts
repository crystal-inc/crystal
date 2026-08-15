import { useCallback } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';

/**
 * Run one canonical workspace action and report its failure to the user.
 *
 * Every Token surface drives the same commands, so every surface needs the
 * same "await it, and if it rejects say so once" shape. Returning whether it
 * succeeded lets a caller keep its follow-up (select the new Set, close the
 * rename input) on the success path without re-catching.
 *
 * `label` completes the sentence "Could not …", so pass a verb phrase:
 * `'delete Token'`, not `'Deletion'`.
 */
export function useNotifiedAction(): (
  label: string,
  action: () => Promise<unknown>,
) => Promise<boolean> {
  return useCallback(async (label, action) => {
    try {
      await action();
      return true;
    } catch {
      notify(`Could not ${label}`, { error: true });
      return false;
    }
  }, []);
}
