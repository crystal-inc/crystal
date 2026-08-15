import { useState, type ReactNode } from 'react';
import { generateId } from '@repo/shared';
import { useVariableActions } from '@/features/editor/core/variables';
import { runNotifiedAction } from '@/shared/runNotifiedAction';
import { CreateSetDialog } from '../components/CreateSetDialog';

interface UseCreateTokenSet {
  /** Wire to the surface's own trigger — a section `+`, a header button. */
  readonly open: () => void;
  /** Render once, anywhere in the surface; it portals out of its container. */
  readonly dialog: ReactNode;
}

/**
 * Creating a Token Set: the dialog, the command behind it, and the trigger that
 * opens them.
 *
 * These are one unit — a trigger with no dialog opens nothing, and the dialog's
 * `onCreate` is the only thing that can answer it — so both Tokens surfaces
 * take it from here rather than each holding its own `isCreating` flag and its
 * own copy of the same handler. Only the TRIGGER differs between them, so only
 * that is left to the caller.
 *
 * A hook returning an element rather than a wrapper component, matching
 * `useConfirmDialog`: a component would have to render the whole surface as its
 * child just to hand back an `open`, which inverts how the surface reads.
 */
export function useCreateTokenSet(
  onCreated: (setId: string) => void,
): UseCreateTokenSet {
  const { addVariableSet } = useVariableActions();
  const [isCreating, setIsCreating] = useState(false);

  const handleCreate = async (name: string) => {
    const id = generateId();
    const created = await runNotifiedAction('create Token Set', () =>
      addVariableSet({ id, name, variables: {} }),
    );
    if (!created) return false;
    onCreated(id);
    setIsCreating(false);
    return true;
  };

  return {
    open: () => setIsCreating(true),
    dialog: (
      <CreateSetDialog
        open={isCreating}
        onCancel={() => setIsCreating(false)}
        onCreate={handleCreate}
      />
    ),
  };
}
