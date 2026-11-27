import { Search } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';

/**
 * The Tokens panel's one search field — List and Table share it. Its look
 * matches the Components panel's search, so the left panel's tabs open on the
 * same field.
 */
export function TokenSearchInput({
  query,
  onQueryChange,
  placeholder = 'Search tokens',
  className,
}: {
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly placeholder?: string;
  /** Layout override from the hosting row, e.g. a width floor. */
  readonly className?: string;
}) {
  return (
    <label
      className={cn(
        'flex h-7 min-w-0 flex-1 items-center gap-2 rounded-[6px] bg-[var(--panel-input-bg)] px-2',
        className,
      )}
    >
      <Search
        aria-hidden='true'
        size={13}
        strokeWidth={1.5}
        className='shrink-0 text-[var(--page-tab-resource-icon)]'
      />
      <input
        type='search'
        aria-label='Search tokens'
        placeholder={placeholder}
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        className='min-w-0 flex-1 bg-transparent text-[13px] font-[450] text-foreground outline-none placeholder:text-foreground-subtle'
      />
    </label>
  );
}
