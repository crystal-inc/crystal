import { Section } from '@repo/ui-kit/layout/Section';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { useSetStatuses } from '@/features/editor/core/tokens';
import { TokenSetList } from '../../shared/components/TokenSetList';
import { useCreateTokenSet, useSetStatusChange } from '../../shared/hooks';

interface TokenSetsSectionProps {
  activeSetId: string | null;
  onSelectSet: (id: string) => void;
}

/**
 * Token Sets, in the canonical cascade order.
 *
 * Cascade order is the GLOBAL Set order — Token Theme selection changes
 * statuses, never this order — so the rows read top-to-bottom as priority. `/`
 * in a Set name is folder structure. The list, the rows, the row menu and the
 * create flow are all shared with every other surface that lists Sets
 * (`TokenSetList`, `SetRow`, `TokenSetRowMenu`, `useCreateTokenSet`); this
 * section owns only the panel's chrome and the question its rows ask.
 *
 * That question is the Set's status in the DOCUMENT — a manual override that
 * clears the active Token Themes. The Token Theme form asks a different one of
 * the same rows, and the two must not be confused: this writes
 * `setTokenSetStatus`, the Token Theme form writes the Token Theme's own
 * `TokenThemeSetConfig`.
 *
 * A manual status clears every active Token Theme, so while any is active a
 * change asks first (`useSetStatusChange`) rather than switching them off
 * behind the user's back.
 */
export function TokenSetsSection({
  activeSetId,
  onSelectSet,
}: TokenSetsSectionProps) {
  const createSet = useCreateTokenSet(onSelectSet);
  const setStatuses = useSetStatuses();
  const statusChange = useSetStatusChange();

  return (
    <>
      <Section
        label='Token sets'
        bodyClassName='px-1 pb-3 flex flex-col gap-0.5'
        showSeparator={false}
        action={
          <SectionAddButton label='Add token set' onClick={createSet.begin} />
        }
      >
        <TokenSetList
          activeSetId={activeSetId}
          onRowClick={onSelectSet}
          onActiveSetDeleted={(remaining) => {
            if (remaining[0]) onSelectSet(remaining[0]);
          }}
          onDuplicated={onSelectSet}
          create={createSet}
          control={(setId) => {
            const status = setStatuses.get(setId);
            if (!status) return undefined;
            return {
              kind: 'status',
              status,
              onChange: (next) => void statusChange.change(setId, next),
            };
          }}
        />
      </Section>
      {statusChange.confirmDialog}
    </>
  );
}
