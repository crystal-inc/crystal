import { useState } from 'react';
import { DragProvider } from '@repo/ui-kit/list/drag';
import {
  useParticipatingTokenSets,
  useSetStatuses,
  useTokenActions,
  useTokenSets,
} from '@/features/editor/core/tokens';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import { DraggableRow } from '@/shared/components/DraggableRow';
import { runNotifiedAction } from '@/shared/runNotifiedAction';
import {
  useTokenSetTree,
  useUsageIndex,
  type UseCreateTokenSet,
} from '../hooks';
import { boundLayerCountForSet } from '../domain/deletionImpact';
import { countNoun } from '@/shared/utils/countNoun';
import { FolderRenameInput } from './FolderRenameInput';
import { SetRow } from './SetRow';
import type { SetRowControl } from './SetRowControl';
import { TokenSetFolderRow } from './TokenSetFolderRow';
import { TokenSetRowMenu } from './TokenSetRowMenu';
import type { TokenSetRowAppearance } from './tokenSetRowStyles';

interface TokenSetListProps {
  registerFlush?: (flush: () => Promise<boolean>) => () => void;
  beforeEdit?: () => Promise<boolean>;
  /** Management uses the same tiles and control metrics as the main view. */
  appearance?: TokenSetRowAppearance;
  activeSetId: string | null;
  /**
   * A row's name was clicked. What that MEANS is the surface's: the List
   * selects the Set, the Table shows it.
   */
  onRowClick: (id: string) => void;
  /**
   * Called only when the ACTIVE Set was deleted, with the cascade order minus
   * that Set — deleting any other Set must not move the selection.
   */
  onActiveSetDeleted?: (remainingSetIds: readonly string[]) => void;
  /** Restrict the listing for a filtered consumer. Omit to list all. */
  visibleSetIds?: ReadonlySet<string> | undefined;
  /** Optional trailing badge per row, such as a search-match count. */
  badge?: (setId: string) => string | undefined;
  /**
   * A row's Duplicate landed — surfaces select the copy so the user sees it.
   * Optional: a surface with no Set selection has nothing to move.
   */
  onDuplicated?: (setId: string) => void;
  /**
   * The question this surface asks about each Set. The control's appearance is
   * the row's (see `SetRowControl`); this only says which value each Set is in
   * and what changing it does. `undefined` leaves that row without a control.
   */
  control: (setId: string) => SetRowControl | undefined;
  /**
   * The create flow, when the surface offers one. The trigger is the surface's
   * own chrome (a section `+`), but the ROW the new Set is named in belongs to
   * the list — it appears where the Set will live, at the end of the list it is
   * joining, and the empty line has to know it is there.
   */
  create?: UseCreateTokenSet | undefined;
}

/**
 * The Token Sets list itself: canonical cascade order, the `/`-folder tree,
 * drag-to-reorder, per-row rename, the row menu, the inline create row and the
 * empty line.
 *
 * Shared by every surface that shows Sets — the List view's Sets section and
 * the Table's Sets column — because the same rows, the same tree and the same
 * actions have to be available on all of them; two renderings of one list can
 * only ever be LIKELY to agree.
 *
 * Surfaces choose the row appearance, the QUESTION each row asks (`control`),
 * and what clicking a name means (`onRowClick`). Rendering and actions,
 * including the row menu, stay here rather than being supplied per surface.
 *
 * Every mutation goes through the canonical commands and is reported on failure
 * through one path, so no surface can silently swallow a rejected action.
 */
export function TokenSetList({
  appearance = 'default',
  registerFlush,
  beforeEdit,
  activeSetId,
  onRowClick,
  onActiveSetDeleted,
  visibleSetIds,
  badge,
  onDuplicated,
  control,
  create,
}: TokenSetListProps) {
  const sets = useTokenSets();
  const { updateTokenSet, removeTokenSet } = useTokenActions();
  const {
    setOrder,
    visibleNodes,
    isFolderCollapsed,
    toggleFolder,
    moveSet,
    drag,
  } = useTokenSetTree({ visibleSetIds });
  const [renamingSetId, setRenamingSetId] = useState<string | null>(null);

  const participating = useParticipatingTokenSets();
  const statuses = useSetStatuses();
  const usageIndex = useUsageIndex();
  const { confirm, element: confirmDialog } = useConfirmDialog();

  /** Asks first, stating what goes: the Set's Tokens and the layers bound to
   *  the paths it wins. Resolves false when the user keeps the Set. */
  const deleteSet = async (setId: string) => {
    const set = sets.get(setId);
    const tokenCount = set?.tokens.size ?? 0;
    const bound = boundLayerCountForSet(setId, {
      sets,
      statuses,
      participating,
      usage: usageIndex,
    });
    const ok = await confirm({
      title: 'Delete set',
      message: `Delete set “${set?.name ?? setId}”${
        tokenCount > 0 ? ` and its ${countNoun(tokenCount, 'token')}` : ''
      }?${
        bound > 0
          ? ` ${countNoun(bound, 'bound layer')} will show broken references.`
          : ''
      }`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      destructive: true,
    });
    if (!ok) return false;
    const deleted = await runNotifiedAction('delete Token Set', () =>
      removeTokenSet(setId),
    );
    if (deleted && setId === activeSetId) {
      onActiveSetDeleted?.(setOrder.filter((id) => id !== setId));
    }
    return deleted;
  };

  return (
    <>
      <DragProvider
        onDragStart={drag.handleDragStart}
        onDragEnd={drag.handleDragEnd}
      >
        {visibleNodes.map((node) => {
          if (node.kind === 'folder') {
            return (
              <TokenSetFolderRow
                appearance={appearance}
                key={`folder:${node.path}`}
                label={node.label}
                level={node.level}
                collapsed={isFolderCollapsed(node.path)}
                onToggle={async () => {
                  if (beforeEdit && !(await beforeEdit())) return;
                  toggleFolder(node.path);
                }}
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
                drag.intent?.type === 'before' &&
                drag.intent.targetId === set.id
              }
              insertLineAfter={
                drag.intent?.type === 'after' && drag.intent.targetId === set.id
              }
            >
              <SetRow
                appearance={appearance}
                name={node.label}
                level={node.level}
                selected={set.id === activeSetId}
                isRenaming={renamingSetId === set.id}
                registerFlush={registerFlush}
                onRename={(next) =>
                  runNotifiedAction('rename Token Set', () =>
                    updateTokenSet(set.id, { name: next }),
                  )
                }
                onRenameDone={() => setRenamingSetId(null)}
                // Clicking the name never touches the trailing control — the two
                // are separate targets on the same row.
                onClick={() => onRowClick(set.id)}
                badge={badge?.(set.id)}
                control={control(set.id)}
                draggable
                // The menu wraps only the NAME button: a ContextMenu nested
                // inside another one's trigger is read as a submenu and never
                // opens, which would make the trailing control's own
                // "Reference only" entry unreachable.
                menu={(nameButton) => (
                  <TokenSetRowMenu
                    context={{
                      setId: set.id,
                      index: setOrder.indexOf(set.id),
                      setCount: sets.size,
                      startRename: async () => {
                        if (beforeEdit && !(await beforeEdit())) return;
                        setRenamingSetId(set.id);
                      },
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

        {/* The new Set is named where it will live, at the end of the list it is
         *  joining. Enter commits, Escape and an empty name abandon it. */}
        {create?.isCreating && (
          <FolderRenameInput
            currentPath=''
            label='New Token Set name'
            placeholder='Enter name (use "/" to group)'
            appearance={appearance}
            registerFlush={registerFlush}
            failureMessage='Could not create the set'
            cancelWhenBlurredEmpty
            onCommit={create.commit}
            onCancel={create.cancel}
          />
        )}

        {/* Read from the document's own Set count, not the filtered listing: a
         *  search that matches nothing is not an empty document. And a user in
         *  the act of making the first Set is not told there are none. */}
        {setOrder.length === 0 && !create?.isCreating && (
          <p className='px-2 py-1 text-caption text-app-label-muted'>
            No Token Sets yet
          </p>
        )}
      </DragProvider>
      {confirmDialog}
    </>
  );
}
