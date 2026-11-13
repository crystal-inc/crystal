import { useRef } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Search } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { Tooltip } from '@repo/ui-kit/overlays';

/** The Tokens panel's one search field — List and Table share it. */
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
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={cn('flex min-w-0 flex-1 items-center gap-3', className)}>
      <label className='flex h-[30px] min-w-0 flex-1 items-center rounded-md bg-[var(--panel-input-bg)] px-2'>
        <input
          ref={input}
          type='search'
          aria-label='Search tokens'
          placeholder={placeholder}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          className='min-w-0 flex-1 bg-transparent text-label font-medium text-foreground outline-none'
        />
      </label>
      <Tooltip label='Search tokens'>
        <Button
          variant='primary'
          className='w-[30px] shrink-0'
          icon={<Search aria-hidden='true' size={14} strokeWidth={1.5} />}
          aria-label='Search tokens'
          onClick={() => input.current?.focus()}
        />
      </Tooltip>
    </div>
  );
}
