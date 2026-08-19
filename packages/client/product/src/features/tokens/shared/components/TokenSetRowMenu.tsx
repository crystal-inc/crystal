import type { ReactNode } from 'react';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { useTokenActions } from '@/features/editor/core/tokens';
import { runNotifiedActionForValue } from '@/shared/runNotifiedAction';
/** What the row menu needs to act on one row. */
export interface TokenSetRowContext {
  readonly setId: string;
  /** Position in the canonical cascade order; `-1` when absent. */
  readonly index: number;
  /** How many Sets the document holds. */
  readonly setCount: number;
  /** Put this row into its inline rename input. */
  readonly startRename: () => void;
  /** Move this Set one place up (`-1`) or down (`+1`) in cascade order. */
  readonly moveSet: (delta: -1 | 1) => void;
  /** Delete this Set through the canonical command, reporting failure. */
  readonly deleteSet: () => Promise<boolean>;
}

interface TokenSetRowMenuProps {
  context: TokenSetRowContext;
  /** The row's name button — the menu wraps only this (see `SetRow.menu`). */
  children: ReactNode;
  /**
   * The copy landed: surfaces select it, so the user sees what they made.
   * Optional — a surface with no Set selection has nothing to move.
   */
  onDuplicated?: (setId: string) => void;
}

/**
 * THE Token Set row menu, for every surface that renders a Set row.
 *
 * The same Set actions have to be available on the basic panel and the advanced
 * manager. Each surface used to hand `TokenSetList` its own
 * menu, and they had drifted in both directions — the panel offered reordering
 * but no duplicate, the manager the reverse, and they disagreed about deleting
 * the last Set. One menu is what makes that claim true rather than coincidental.
 *
 * Deleting the LAST Set is allowed: a document may hold zero Token Sets, and the
 * next authored Token lazily recreates `Global`.
 */
export function TokenSetRowMenu({
  context,
  children,
  onDuplicated,
}: TokenSetRowMenuProps) {
  const { duplicateTokenSet } = useTokenActions();
  const { setId, index, setCount, startRename, moveSet, deleteSet } = context;

  async function duplicate() {
    const result = await runNotifiedActionForValue('duplicate Token Set', () =>
      duplicateTokenSet(setId),
    );
    if (result.ok) onDuplicated?.(result.value);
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
