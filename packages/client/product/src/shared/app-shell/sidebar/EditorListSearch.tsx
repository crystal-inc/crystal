import type { Ref } from 'react';
import { Search } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';

/** Full-width search for the editor's flush side lists. */
export function EditorListSearch({
  label,
  placeholder = label,
  query,
  onQueryChange,
  onDismiss,
  inputRef,
  className,
}: {
  label: string;
  placeholder?: string;
  query: string;
  onQueryChange(value: string): void;
  /** Escape ends the search and gives the keyboard back. */
  onDismiss?(): void;
  inputRef?: Ref<HTMLInputElement>;
  className?: string;
}) {
  return (
    <label
      className={cn(
        'flex h-[30px] min-w-0 flex-1 items-center gap-2 rounded-[8px] bg-[var(--app-field-bg)] [box-shadow:var(--app-control-shadow)] px-2 text-[12px] leading-[18px] font-normal tracking-[-0.07px] text-[var(--editor-list-text)]',
        className,
      )}
    >
      <Search
        aria-hidden='true'
        className='shrink-0'
        size={16}
        strokeWidth={1.5}
      />
      <input
        ref={inputRef}
        type='search'
        aria-label={label}
        placeholder={placeholder}
        className='h-full min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-app-label-muted'
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !onDismiss) return;
          event.stopPropagation();
          event.currentTarget.blur();
          onDismiss();
        }}
      />
    </label>
  );
}
