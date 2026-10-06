import { useState } from 'react';
import { generateId } from '@repo/shared';
import { useTokenActions } from '@/features/editor/core/tokens';
import { runNotifiedAction } from '@/shared/runNotifiedAction';

export interface UseCreateTokenSet {
  /** A Set is being named right now — the list shows a row for it. */
  readonly isCreating: boolean;
  /** Wire to the surface's own trigger — a section `+`, a header button. */
  readonly begin: () => void;
  /** The typed name. Empty means the user changed their mind. */
  readonly commit: (name: string) => Promise<boolean>;
  /** Escape, or anything else that abandons the row. */
  readonly cancel: () => void;
}

/**
 * Creating a Token Set: naming it in the list, and the command behind that.
 *
 * The name IS the whole of a new Set — there is nothing else to fill in — so it
 * is typed where the Set will live, the way a page is named. A dialog for one
 * field asks the user to leave the list, look at a form, and come back to find
 * out where the thing landed.
 *
 * Failure keeps the row open. `runNotifiedAction` has already said what went
 * wrong, and the name that caused it is still there to fix — closing the row
 * would make the user retype it to find out.
 */
export function useCreateTokenSet(
  onCreated: (setId: string) => void,
): UseCreateTokenSet {
  const { addTokenSet } = useTokenActions();
  const [isCreating, setIsCreating] = useState(false);

  const commit = async (name: string) => {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setIsCreating(false);
      return true;
    }
    const id = generateId();
    const created = await runNotifiedAction('create Token Set', () =>
      addTokenSet({ id, name: trimmed, tokens: {} }),
    );
    if (!created) return false;
    onCreated(id);
    setIsCreating(false);
    return true;
  };

  return {
    isCreating,
    begin: () => setIsCreating(true),
    commit,
    cancel: () => setIsCreating(false),
  };
}
