import { Eye, EyeOff, Search } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { VariablesToolbarButton } from './VariablesWorkbenchControls';

interface VariablesListToolbarProps {
  unusedCount: number;
  unusedFilter: boolean;
  showEmptyGroups: boolean;
  onSearchQueryChange: (query: string) => void;
  onUnusedFilterChange: (enabled: boolean) => void;
  onDeleteAllUnused: () => void;
  onShowEmptyGroupsChange: (show: boolean) => void;
}

export function VariablesListToolbar({
  unusedCount,
  unusedFilter,
  showEmptyGroups,
  onSearchQueryChange,
  onUnusedFilterChange,
  onDeleteAllUnused,
  onShowEmptyGroupsChange,
}: VariablesListToolbarProps) {
  const unusedLabel = `${unusedCount} unused variable${unusedCount === 1 ? '' : 's'}`;

  return (
    <div className='flex shrink-0 items-center gap-1 border-b border-[var(--panel-separator)] px-3 py-2'>
      <div className='flex h-7 flex-1 items-center gap-1.5 rounded-md bg-[var(--panel-input-bg)] px-2 focus-within:ring-1 focus-within:ring-primary'>
        <Search
          aria-hidden='true'
          size={12}
          className='shrink-0 text-[var(--foreground-muted)]'
        />
        <input
          type='search'
          name='variables-workbench-search'
          aria-label='Search variables'
          autoComplete='off'
          placeholder='Search variables…'
          onChange={(event) => onSearchQueryChange(event.target.value)}
          className='flex-1 bg-transparent text-label text-[var(--foreground)] outline-none placeholder:text-[var(--foreground-muted)]'
        />
      </div>
      {unusedCount > 0 ? (
        <button
          type='button'
          onClick={() => onUnusedFilterChange(!unusedFilter)}
          title={`${unusedLabel} — click to toggle filter`}
          className={cn(
            'h-7 shrink-0 rounded-md px-2 text-caption transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30',
            unusedFilter
              ? 'bg-[var(--surface-hover)] text-[var(--foreground)]'
              : 'text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)]',
          )}
        >
          {unusedCount} unused
        </button>
      ) : null}
      {unusedFilter ? (
        <button
          type='button'
          onClick={onDeleteAllUnused}
          title={`Delete all ${unusedLabel}`}
          className='h-7 shrink-0 rounded-md px-2 text-caption text-[var(--danger)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
        >
          Delete all
        </button>
      ) : null}
      <VariablesToolbarButton
        title={showEmptyGroups ? 'Hide empty groups' : 'Show empty groups'}
        active={!showEmptyGroups}
        onClick={() => onShowEmptyGroupsChange(!showEmptyGroups)}
      >
        {showEmptyGroups ? (
          <Eye aria-hidden='true' size={14} />
        ) : (
          <EyeOff aria-hidden='true' size={14} />
        )}
      </VariablesToolbarButton>
    </div>
  );
}
