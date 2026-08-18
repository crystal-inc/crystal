import { Section } from '@repo/ui-kit/layout/Section';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { useSetOrder } from '@/features/editor/core/tokens';
import { TokenSetList } from '../../shared/components/TokenSetList';
import { useCreateTokenSet } from '../../shared/hooks';
import { InlineRenameInput } from '../../shared/components/InlineRenameInput';

interface TokenSetsSectionProps {
  activeSetId: string | null;
  onSelectSet: (id: string) => void;
}

/**
 * Token Sets, in the canonical cascade order.
 *
 * Cascade order is the GLOBAL Set order — Theme selection changes statuses,
 * never this order — so the rows read top-to-bottom as priority. `/` in a Set
 * name is folder structure. The list, the row menu and the create flow are all
 * shared with the advanced manager (`TokenSetList`, `TokenSetRowMenu`,
 * `useCreateTokenSet`); this section owns only the panel's chrome.
 */
export function TokenSetsSection({
  activeSetId,
  onSelectSet,
}: TokenSetsSectionProps) {
  const setOrder = useSetOrder();
  const createSet = useCreateTokenSet(onSelectSet);

  return (
    <Section
      label='Token sets'
      bodyClassName='px-1 pb-2 flex flex-col gap-0.5'
      showSeparator={false}
      action={
        <SectionAddButton label='Add token set' onClick={createSet.begin} />
      }
    >
      <TokenSetList
        activeSetId={activeSetId}
        onSelectSet={onSelectSet}
        onActiveSetDeleted={(remaining) => {
          if (remaining[0]) onSelectSet(remaining[0]);
        }}
        onDuplicated={onSelectSet}
      />

      {/* The new Set is named where it will live, at the end of the list it is
       *  joining. Enter commits, Escape and an empty name abandon it. */}
      {createSet.isCreating && (
        <InlineRenameInput
          name=''
          aria-label='New Token Set name'
          placeholder='Enter name (use "/" to group)'
          className='px-2'
          onCommit={createSet.commit}
          onCancel={createSet.cancel}
        />
      )}

      {setOrder.length === 0 && !createSet.isCreating && (
        <p className='px-2 py-1 text-caption text-[var(--foreground-muted)]'>
          No Token Sets yet
        </p>
      )}
    </Section>
  );
}
