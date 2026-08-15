import { useCallback, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from '@repo/ui-kit/icons';
import { Section } from '@repo/ui-kit/layout/Section';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { DragProvider } from '@repo/ui-kit/list/drag';
import { notify } from '@repo/ui-kit/feedback/notify';
import { generateId } from '@repo/shared';
import {
  useOrderedSets,
  useSetOrder,
  useSetStatuses,
  useVariableSets,
  useVariableActions,
} from '@/features/editor/core/variables';
import { DraggableRow } from '@/shared/components/DraggableRow';
import { SetRow } from '@/features/variables/manager/components/SetRow';
import { CreateSetDialog } from '@/features/variables/manager/components/CreateSetDialog';
import { useSetsDrag } from '@/features/variables/manager/hooks/useSetsDrag';
import { buildSetsTree } from '../../shared/setsTree';
import { hasCollapsedAncestor } from '../../shared/domain/pathUtils';

interface TokenSetsSectionProps {
  activeSetId: string | null;
  onSelectSet: (id: string) => void;
}

/**
 * Token Sets, in the canonical cascade order.
 *
 * Cascade order is the GLOBAL Set order — Theme selection changes statuses,
 * never this order — so the rows here read top-to-bottom as priority. `/` in a
 * Set name is folder structure, preserved by `buildSetsTree`.
 *
 * Reorder has two affordances over the same canonical command: pointer drag
 * (the shared list-reorder primitive, as in the advanced manager) and Move
 * up / Move down in the row menu, which is what makes reordering reachable
 * without a pointer.
 */
export function TokenSetsSection({
  activeSetId,
  onSelectSet,
}: TokenSetsSectionProps) {
  const sets = useVariableSets();
  const orderedSets = useOrderedSets();
  const setOrder = useSetOrder();
  const setStatuses = useSetStatuses();
  const {
    addVariableSet,
    updateVariableSet,
    removeVariableSet,
    reorderVariableSets,
    setVariableSetStatus,
  } = useVariableActions();

  const [isCreating, setIsCreating] = useState(false);
  const [renamingSetId, setRenamingSetId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const getSetOrder = useCallback(() => setOrder, [setOrder]);
  const { intent, handleDragStart, handleDragEnd } = useSetsDrag(
    reorderVariableSets,
    getSetOrder,
  );

  const tree = useMemo(
    () => buildSetsTree(orderedSets.map((set) => ({ id: set.id, name: set.name }))),
    [orderedSets],
  );

  const toggleFolder = useCallback((path: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const run = async (label: string, action: () => Promise<unknown>) => {
    try {
      await action();
      return true;
    } catch {
      notify(`Could not ${label}`, { error: true });
      return false;
    }
  };

  /** Move one Set by `delta` places in the canonical cascade order. */
  const moveSet = (setId: string, delta: -1 | 1) => {
    const current = [...setOrder];
    const from = current.indexOf(setId);
    const to = from + delta;
    if (from === -1 || to < 0 || to >= current.length) return;
    const [moved] = current.splice(from, 1);
    if (!moved) return;
    current.splice(to, 0, moved);
    void run('reorder Token Sets', () => reorderVariableSets(current));
  };

  const handleDuplicate = async (setId: string) => {
    const set = sets.get(setId);
    if (!set) return;
    const duplicate = {
      id: generateId(),
      name: `${set.name} copy`,
      variables: Object.fromEntries(
        [...set.variables].map(([id, variable]) => [id, structuredClone(variable)]),
      ),
    };
    if (await run('duplicate Token Set', () => addVariableSet(duplicate))) {
      onSelectSet(duplicate.id);
    }
  };

  const handleDelete = async (setId: string) => {
    if (await run('delete Token Set', () => removeVariableSet(setId))) {
      if (activeSetId !== setId) return;
      const remaining = setOrder.filter((id) => id !== setId);
      if (remaining[0]) onSelectSet(remaining[0]);
    }
  };

  const handleCreate = async (name: string) => {
    const id = generateId();
    if (!(await run('create Token Set', () => addVariableSet({ id, name, variables: {} })))) {
      return false;
    }
    onSelectSet(id);
    setIsCreating(false);
    return true;
  };

  const visibleNodes = tree.filter((node) => {
    const path = node.kind === 'folder' ? node.path : node.parentPath;
    if (!path) return true;
    if (node.kind === 'leaf' && collapsed.has(path)) return false;
    return !hasCollapsedAncestor(path, collapsed, '/');
  });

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
      <DragProvider onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
        {visibleNodes.map((node) => {
          if (node.kind === 'folder') {
            const Chevron = collapsed.has(node.path) ? ChevronRight : ChevronDown;
            return (
              <button
                key={`folder:${node.path}`}
                type='button'
                onClick={() => toggleFolder(node.path)}
                style={{ paddingLeft: 8 + 5 * node.level }}
                className='flex items-center gap-1.5 w-full pr-2 py-1 text-label text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] rounded-md transition-colors'
              >
                <Chevron size={10} />
                <span className='truncate flex-1 text-left'>{node.label}</span>
              </button>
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
              insertLineBefore={intent?.type === 'before' && intent.targetId === set.id}
              insertLineAfter={intent?.type === 'after' && intent.targetId === set.id}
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
                      <ContextMenu.Item
                        onSelect={() => void handleDuplicate(set.id)}
                      >
                        Duplicate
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

      {orderedSets.length === 0 && (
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
