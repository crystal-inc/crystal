import { Search } from '@repo/ui-kit/icons';
import { Select } from '@repo/ui-kit/inputs/Select';
import {
  useOrderedSets,
  useTokenSetFilter,
} from '@/features/editor/core/tokens';

/** The filter's "no narrowing" value — never a Set id. */
const ALL_SETS = '__all_sets__';

/** Search across Sections, and narrow the list to one Set (spec §4.1.4). */
export function TokenSearchRow({
  query,
  onQueryChange,
}: {
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
}) {
  const sets = useOrderedSets();
  const { filterSetId, setFilter } = useTokenSetFilter();
  return (
    <div className='flex items-center gap-1.5'>
      <label className='flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md bg-[var(--panel-input-bg)] px-2'>
        <Search
          aria-hidden='true'
          size={12}
          strokeWidth={1.5}
          className='shrink-0 text-foreground-muted'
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
          ...sets.map((set) => ({ value: set.id, label: set.name })),
        ]}
        aria-label='Set filter'
        className='w-[118px] shrink-0'
      />
    </div>
  );
}
