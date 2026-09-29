import { Search } from '@repo/ui-kit/icons';

/** The Tokens panel's one search field — List and Table share it. */
export function TokenSearchInput({
  query,
  onQueryChange,
  placeholder = 'Search tokens',
}: {
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly placeholder?: string;
}) {
  return (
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
        placeholder={placeholder}
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        className='min-w-0 flex-1 bg-transparent text-label text-foreground outline-none'
      />
    </label>
  );
}
