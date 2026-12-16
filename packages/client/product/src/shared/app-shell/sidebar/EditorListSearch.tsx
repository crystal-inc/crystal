import { Search } from '@repo/ui-kit/icons';

/** Full-width search for the editor's flush side lists. */
export function EditorListSearch({
  label,
  query,
  onQueryChange,
}: {
  label: string;
  query: string;
  onQueryChange(value: string): void;
}) {
  return (
    <label className='flex h-[30px] min-w-0 flex-1 items-center gap-2 rounded-[6px] bg-[var(--editor-list-control)] px-2 text-[12px] leading-[18px] font-normal tracking-[-0.07px] text-[var(--editor-list-text)] focus-within:ring-1 focus-within:ring-foreground/25'>
      <Search
        aria-hidden='true'
        className='shrink-0'
        size={16}
        strokeWidth={1.5}
      />
      <input
        type='search'
        aria-label={label}
        placeholder={label}
        className='h-full min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-[var(--editor-list-text)]'
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
      />
    </label>
  );
}
