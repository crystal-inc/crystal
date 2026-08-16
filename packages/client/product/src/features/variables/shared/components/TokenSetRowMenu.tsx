import type { ReactNode } from 'react';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { useVariableActions } from '@/features/editor/core/variables';
import { runNotifiedActionForValue } from '@/shared/runNotifiedAction';
import type { TokenSetRowContext } from './TokenSetList';

interface TokenSetRowMenuProps {
  context: TokenSetRowContext;
  /** The row's name button — the menu wraps only this (see `SetRow.menu`). */
  children: ReactNode;
  /** The copy landed: surfaces select it, so the user sees what they made. */
  onDuplicated: (setId: string) => void;
}

/**
 * THE Token Set row menu, for every surface that renders a Set row.
 *
 * §10.2: "the same status semantics and actions are available in the basic
 * panel and advanced manager". Each surface used to hand `TokenSetList` its own
 * menu, and they had drifted in both directions — the panel offered reordering
 * but no duplicate, the manager the reverse, and they disagreed about deleting
 * the last Set. One menu is what makes that claim true rather than coincidental.
 *
 * Deleting the LAST Set is allowed: §5.4 lets a document hold zero Token Sets,
 * and the next authored Token lazily recreates `Global`.
 */
export function TokenSetRowMenu({
  context,
  children,
  onDuplicated,
}: TokenSetRowMenuProps) {
  const { duplicateVariableSet } = useVariableActions();
  const { setId, index, setCount, startRename, moveSet, deleteSet } = context;

  async function duplicate() {
    const result = await runNotifiedActionForValue('duplicate Token Set', () =>
      duplicateVariableSet(setId),
    );
    if (result.ok) onDuplicated(result.value);
  }

  return (
    <ContextMenu>
      <ContextMenu.Trigger className='flex flex-1 min-w-0'>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Content>
        <ContextMenu.Item onSelect={startRename}>Rename</ContextMenu.Item>
        <ContextMenu.Item onSelect={() => void duplicate()}>
          Duplicate
        </ContextMenu.Item>
        <ContextMenu.Separator />
        <ContextMenu.Item disabled={index <= 0} onSelect={() => moveSet(-1)}>
          Move up
        </ContextMenu.Item>
        <ContextMenu.Item
          disabled={index === -1 || index >= setCount - 1}
          onSelect={() => moveSet(1)}
        >
          Move down
        </ContextMenu.Item>
        <ContextMenu.Separator />
        <ContextMenu.Item destructive onSelect={() => void deleteSet()}>
          Delete
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
}
