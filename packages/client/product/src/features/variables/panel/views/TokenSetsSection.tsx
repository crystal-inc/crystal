import { Section } from '@repo/ui-kit/layout/Section';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { useSetOrder } from '@/features/editor/core/variables';
import { TokenSetList } from '../../shared/components/TokenSetList';
import { TokenSetRowMenu } from '../../shared/components/TokenSetRowMenu';
import { useCreateTokenSet } from '../../shared/hooks';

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
      action={<SectionAddButton label='Add token set' onClick={createSet.open} />}
    >
      <TokenSetList
        activeSetId={activeSetId}
        onSelectSet={onSelectSet}
        onActiveSetDeleted={(remaining) => {
          if (remaining[0]) onSelectSet(remaining[0]);
        }}
        renderRowMenu={(context, nameButton) => (
          <TokenSetRowMenu context={context} onDuplicated={onSelectSet}>
            {nameButton}
          </TokenSetRowMenu>
        )}
      />

      {setOrder.length === 0 && (
        <p className='px-2 py-1 text-caption text-[var(--foreground-muted)]'>
          No Token Sets yet
        </p>
      )}

      {createSet.dialog}
    </Section>
  );
}
