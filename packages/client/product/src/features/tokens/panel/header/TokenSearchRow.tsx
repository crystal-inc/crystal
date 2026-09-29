import type { TokenSetStatus } from '@repo/engine/tokens';
import type { ReactNode } from 'react';
import { Search } from '@repo/ui-kit/icons';
import { Select } from '@repo/ui-kit/inputs/Select';
import {
  useOrderedSets,
  useSetStatuses,
  useTokenSetFilter,
} from '@/features/editor/core/tokens';

/** The filter's "no narrowing" value — never a Set id. */
const ALL_SETS = '__all_sets__';

/**
 * What a Set filter option adds after the Set's name: narrowing to a Set the
 * list does not otherwise apply shows its pills dimmed, so the option says why
 * before it is chosen.
 */
const STATUS_SUFFIX: Record<TokenSetStatus, string | null> = {
  enabled: null,
  'reference-only': 'reference',
  disabled: 'disabled',
};

function setOptionLabel(name: string, status: TokenSetStatus | undefined): string {
  const suffix = status === undefined ? null : STATUS_SUFFIX[status];
  return suffix === null ? name : `${name} · ${suffix}`;
}

/**
 * Search across Sections, and narrow the list to one Set (spec §4.1.4); the
 * row's primary action rides at its end.
 */
export function TokenSearchRow({
  query,
  onQueryChange,
  action,
}: {
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly action?: ReactNode;
}) {
  const sets = useOrderedSets();
  const statuses = useSetStatuses();
  const { filterSetId, setFilter } = useTokenSetFilter();
  return (
    <div className='flex items-center gap-1.5'>
      <label className='flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md bg-[var(--panel-input-bg)] px-2'>
        <Search
          aria-hidden='true'
          size={12}
          strokeWidth={1.5}
          className='shrink-0 text-app-label-muted'
        />
        <input
          type='search'
          aria-label='Search tokens'
          placeholder='Search tokens'
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          className='min-w-0 flex-1 bg-transparent text-label text-foreground outline-none'
        />
      </label>
      <Select
        value={filterSetId ?? ALL_SETS}
        onChange={(value) => setFilter(value === ALL_SETS ? null : value)}
        options={[
          { value: ALL_SETS, label: 'All sets' },
          ...sets.map((set) => ({
            value: set.id,
            label: setOptionLabel(set.name, statuses.get(set.id)),
          })),
        ]}
        aria-label='Set filter'
        className='w-[118px] min-w-0 shrink'
      />
      {action}
    </div>
  );
}
