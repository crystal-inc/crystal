import { useState } from 'react';
import { DragProvider } from '@repo/ui-kit/list/drag';
import {
  useSetStatuses,
  useVariableActions,
  useVariableSets,
} from '@/features/editor/core/variables';
import { DraggableRow } from '@/shared/components/DraggableRow';
import { runNotifiedAction } from '@/shared/runNotifiedAction';
import { useTokenSetTree } from '../hooks';
import { SetRow } from './SetRow';
import { TokenSetFolderRow } from './TokenSetFolderRow';
import { TokenSetRowMenu } from './TokenSetRowMenu';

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

interface TokenSetListProps {
  activeSetId: string | null;
  onSelectSet: (id: string) => void;
  /**
   * Called only when the ACTIVE Set was deleted, with the cascade order minus
   * that Set — deleting any other Set must not move the selection.
   */
  onActiveSetDeleted?: (remainingSetIds: readonly string[]) => void;
  /** Restrict the listing (the advanced manager's search). Omit to list all. */
  visibleSetIds?: ReadonlySet<string> | undefined;
  /** Optional trailing badge per row (the manager's search-match count). */
  badge?: (setId: string) => string | undefined;
  /** A row's Duplicate landed — surfaces select the copy so the user sees it. */
  onDuplicated: (setId: string) => void;
}

/**
 * The Token Sets list itself: canonical cascade order, the `/`-folder tree,
 * drag-to-reorder, per-row selection, rename and status control.
 *
 * Shared by the basic panel and the advanced manager, because §10.2 requires
 * that "the same status semantics and actions are available in the basic panel
 * and advanced manager" — two renderings of one list can only ever be likely to
 * agree. What legitimately differs is the CHROME around it and the contents of
 * a row's context menu, so the menu is a slot and everything else is here.
 *
 * Every mutation goes through the canonical commands and is reported on failure
 * through one path, so no surface can silently swallow a rejected action.
 */
export function TokenSetList({
  activeSetId,
  onSelectSet,
  onActiveSetDeleted,
  visibleSetIds,
  badge,
  onDuplicated,
}: TokenSetListProps) {
  const sets = useVariableSets();
  const setStatuses = useSetStatuses();
  const { updateVariableSet, removeVariableSet, setVariableSetStatus } =
    useVariableActions();
  const { setOrder, visibleNodes, isFolderCollapsed, toggleFolder, moveSet, drag } =
    useTokenSetTree({ visibleSetIds });
  const [renamingSetId, setRenamingSetId] = useState<string | null>(null);

  const deleteSet = async (setId: string) => {
    const deleted = await runNotifiedAction('delete Token Set', () =>
      removeVariableSet(setId),
    );
    if (deleted && setId === activeSetId) {
      onActiveSetDeleted?.(setOrder.filter((id) => id !== setId));
    }
    return deleted;
  };

  return (
    <DragProvider
      onDragStart={drag.handleDragStart}
      onDragEnd={drag.handleDragEnd}
    >
      {visibleNodes.map((node) => {
        if (node.kind === 'folder') {
          return (
            <TokenSetFolderRow
              key={`folder:${node.path}`}
              label={node.label}
              level={node.level}
              collapsed={isFolderCollapsed(node.path)}
              onToggle={() => toggleFolder(node.path)}
            />
          );
        }

        const set = sets.get(node.setId);
        if (!set) return null;

        return (
          <DraggableRow
            key={set.id}
            id={set.id}
            dataAttribute='data-set-id'
            insertLineBefore={
              drag.intent?.type === 'before' && drag.intent.targetId === set.id
            }
            insertLineAfter={
              drag.intent?.type === 'after' && drag.intent.targetId === set.id
            }
          >
            <SetRow
              name={node.label}
              level={node.level}
              selected={set.id === activeSetId}
              isRenaming={renamingSetId === set.id}
              onRename={(next) =>
                runNotifiedAction('rename Token Set', () =>
                  updateVariableSet(set.id, { name: next }),
                )
              }
              onRenameDone={() => setRenamingSetId(null)}
              // Selecting a Set never changes its status — the status control
              // is a separate target on the same row.
              onClick={() => onSelectSet(set.id)}
              badge={badge?.(set.id)}
              status={setStatuses.get(set.id)}
              onStatusChange={(next) =>
                void runNotifiedAction('change Token Set status', () =>
                  setVariableSetStatus(set.id, next),
                )
              }
              draggable
              // The menu wraps only the NAME button: a ContextMenu nested
              // inside another one's trigger is read as a submenu and never
              // opens, which would make the status control's own
              // "Reference only" entry unreachable.
              menu={(nameButton) => (
                <TokenSetRowMenu
                  context={{
                    setId: set.id,
                    index: setOrder.indexOf(set.id),
                    setCount: sets.size,
                    startRename: () => setRenamingSetId(set.id),
                    moveSet: (delta) => moveSet(set.id, delta),
                    deleteSet: () => deleteSet(set.id),
                  }}
                  onDuplicated={onDuplicated}
                >
                  {nameButton}
                </TokenSetRowMenu>
              )}
            />
          </DraggableRow>
        );
      })}
    </DragProvider>
  );
}
