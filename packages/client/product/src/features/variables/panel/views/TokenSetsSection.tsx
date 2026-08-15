import { useState } from 'react';
import { Section } from '@repo/ui-kit/layout/Section';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { generateId } from '@repo/shared';
import { useSetOrder, useVariableActions } from '@/features/editor/core/variables';
import { CreateSetDialog } from '../../shared/components/CreateSetDialog';
import { TokenSetList } from '../../shared/components/TokenSetList';
import { runNotifiedAction } from '../../shared/domain/runNotifiedAction';

interface TokenSetsSectionProps {
  activeSetId: string | null;
  onSelectSet: (id: string) => void;
}

/**
 * Token Sets, in the canonical cascade order.
 *
 * Cascade order is the GLOBAL Set order — Theme selection changes statuses,
 * never this order — so the rows read top-to-bottom as priority. `/` in a Set
 * name is folder structure. The list itself is `TokenSetList`, shared with the
 * advanced manager; this section owns only the panel's chrome, its create
 * dialog, and the contents of a row's menu.
 */
export function TokenSetsSection({
  activeSetId,
  onSelectSet,
}: TokenSetsSectionProps) {
  const setOrder = useSetOrder();
  const { addVariableSet } = useVariableActions();
  const [isCreating, setIsCreating] = useState(false);

  const handleCreate = async (name: string) => {
    const id = generateId();
    const created = await runNotifiedAction('create Token Set', () =>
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
      <TokenSetList
        activeSetId={activeSetId}
        onSelectSet={onSelectSet}
        onActiveSetDeleted={(remaining) => {
          if (remaining[0]) onSelectSet(remaining[0]);
        }}
        renderRowMenu={(
          { index, setCount, startRename, moveSet, deleteSet },
          nameButton,
        ) => (
            <ContextMenu>
              <ContextMenu.Trigger className='flex flex-1 min-w-0'>
                {nameButton}
              </ContextMenu.Trigger>
              <ContextMenu.Content>
                <ContextMenu.Item onSelect={startRename}>Rename</ContextMenu.Item>
                <ContextMenu.Separator />
                <ContextMenu.Item
                  disabled={index <= 0}
                  onSelect={() => moveSet(-1)}
                >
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
        )}
      />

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
