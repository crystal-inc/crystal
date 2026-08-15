import { useState, type ReactNode } from 'react';
import { generateId } from '@repo/shared';
import { useVariableActions } from '@/features/editor/core/variables';
import { runNotifiedAction } from '@/shared/runNotifiedAction';
import { CreateSetDialog } from './CreateSetDialog';

interface CreateTokenSetActionProps {
  /** Called with the new Set's id once it exists, so a surface can select it. */
  onCreated: (setId: string) => void;
  /** The surface's own trigger, wired to `open` — a section `+`, a header button. */
  children: (open: () => void) => ReactNode;
}

/**
 * Creating a Token Set: the trigger, the dialog, and the command behind it.
 *
 * These three are one unit — a trigger with no dialog opens nothing, and the
 * dialog's `onCreate` is the only thing that can answer it — so both Tokens
 * surfaces mount this rather than each holding its own `isCreating` flag and
 * its own copy of the same handler. Only the TRIGGER differs between them,
 * which is why that part alone is a slot.
 */
export function CreateTokenSetAction({
  onCreated,
  children,
}: CreateTokenSetActionProps) {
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

  return (
    <>
      {children(() => setIsCreating(true))}
      <CreateSetDialog
        open={isCreating}
        onCancel={() => setIsCreating(false)}
        onCreate={handleCreate}
      />
    </>
  );
}
