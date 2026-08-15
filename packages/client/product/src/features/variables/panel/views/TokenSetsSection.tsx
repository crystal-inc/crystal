import { useState } from 'react';
import { Section } from '@repo/ui-kit/layout/Section';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { DragProvider } from '@repo/ui-kit/list/drag';
import { generateId } from '@repo/shared';
import {
  useSetStatuses,
  useVariableActions,
  useVariableSets,
} from '@/features/editor/core/variables';
import { DraggableRow } from '@/shared/components/DraggableRow';
import { SetRow } from '../../shared/components/SetRow';
import { TokenSetFolderRow } from '../../shared/components/TokenSetFolderRow';
import { CreateSetDialog } from '../../shared/components/CreateSetDialog';
import { useNotifiedAction, useTokenSetTree } from '../../shared/hooks';

interface TokenSetsSectionProps {
  activeSetId: string | null;
  onSelectSet: (id: string) => void;
}

/**
 * Token Sets, in the canonical cascade order.
 *
 * Cascade order is the GLOBAL Set order — Theme selection changes statuses,
 * never this order — so the rows read top-to-bottom as priority. `/` in a Set
 * name is folder structure. The order, the folder tree and both reorder
 * affordances come from `useTokenSetTree`, which the advanced manager shares,
 * so the two surfaces cannot drift.
 */
export function TokenSetsSection({
  activeSetId,
  onSelectSet,
}: TokenSetsSectionProps) {
  const sets = useVariableSets();
  const setStatuses = useSetStatuses();
  const { addVariableSet, updateVariableSet, removeVariableSet, setVariableSetStatus } =
    useVariableActions();
  const run = useNotifiedAction();
  const { setOrder, visibleNodes, isFolderCollapsed, toggleFolder, moveSet, drag } =
    useTokenSetTree();

  const [isCreating, setIsCreating] = useState(false);
  const [renamingSetId, setRenamingSetId] = useState<string | null>(null);

  const handleDelete = async (setId: string) => {
    if (!(await run('delete Token Set', () => removeVariableSet(setId)))) return;
    if (activeSetId !== setId) return;
    const remaining = setOrder.filter((id) => id !== setId);
    if (remaining[0]) onSelectSet(remaining[0]);
  };

  const handleCreate = async (name: string) => {
    const id = generateId();
    const created = await run('create Token Set', () =>
      addVariableSet({ id, name, variables: {} }),
    );
    if (!created) return false;
    onSelectSet(id);
    setIsCreating(false);
    return true;
  };

  return (
    <Section
      label='Token sets'
      bodyClassName='px-1 pb-2 flex flex-col gap-0.5'
      action={
        <SectionAddButton
          label='Add token set'
          onClick={() => setIsCreating(true)}
        />
      }
    >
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
          const index = setOrder.indexOf(set.id);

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
                  run('rename Token Set', () =>
                    updateVariableSet(set.id, { name: next }),
                  )
                }
                onRenameDone={() => setRenamingSetId(null)}
                // Selecting a Set never changes its status — the status
                // control is a separate target on the same row.
                onClick={() => onSelectSet(set.id)}
                status={setStatuses.get(set.id)}
                onStatusChange={(next) =>
                  void run('change Token Set status', () =>
                    setVariableSetStatus(set.id, next),
                  )
                }
                draggable
                menu={(nameButton) => (
                  <ContextMenu>
                    <ContextMenu.Trigger className='flex flex-1 min-w-0'>
                      {nameButton}
                    </ContextMenu.Trigger>
                    <ContextMenu.Content>
                      <ContextMenu.Item onSelect={() => setRenamingSetId(set.id)}>
                        Rename
                      </ContextMenu.Item>
                      <ContextMenu.Separator />
                      <ContextMenu.Item
                        disabled={index <= 0}
                        onSelect={() => moveSet(set.id, -1)}
                      >
                        Move up
                      </ContextMenu.Item>
                      <ContextMenu.Item
                        disabled={index === -1 || index >= setOrder.length - 1}
                        onSelect={() => moveSet(set.id, 1)}
                      >
                        Move down
                      </ContextMenu.Item>
                      <ContextMenu.Separator />
                      <ContextMenu.Item
                        destructive
                        onSelect={() => void handleDelete(set.id)}
                      >
                        Delete
                      </ContextMenu.Item>
                    </ContextMenu.Content>
                  </ContextMenu>
                )}
              />
            </DraggableRow>
          );
        })}
      </DragProvider>

      {setOrder.length === 0 && (
        <p className='px-2 py-1 text-caption text-[var(--foreground-muted)]'>
          No Token Sets yet
        </p>
      )}

      <CreateSetDialog
        open={isCreating}
        onCancel={() => setIsCreating(false)}
        onCreate={handleCreate}
      />
    </Section>
  );
}
