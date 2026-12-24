import { useState } from 'react';
import { Search } from '@repo/ui-kit/icons';
import { useDeferredAutoFocus } from '@repo/ui-kit/hooks';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';

/** An empty browser tab: one field to go somewhere from. */
export function BrowserStartScreen({
  onGo,
}: {
  /** Goes to an address, or searches for what was typed. */
  onGo: (input: string) => void;
}) {
  const [value, setValue] = useState('');
  const focusRef = useDeferredAutoFocus<HTMLInputElement>();
  return (
    <div className='flex h-full flex-col items-center overflow-y-auto px-6 pt-[22vh] pb-6'>
      <form
        role='search'
        className='relative w-full max-w-[480px] rounded-[12px] bg-[var(--floating-bg)] [box-shadow:var(--floating-shadow)]'
        onSubmit={(event) => {
          event.preventDefault();
          if (value.trim()) onGo(value);
        }}
      >
        <Search
          size={16}
          aria-hidden='true'
          className='pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-app-label-muted'
        />
        <input
          ref={focusRef}
          type='text'
          inputMode='url'
          autoCapitalize='none'
          autoCorrect='off'
          spellCheck={false}
          aria-label='Search or enter a URL'
          placeholder='Search or enter a URL'
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className='h-12 w-full rounded-[inherit] bg-transparent pr-4 pl-11 text-title text-foreground outline-none placeholder:text-app-label-muted focus-visible:ring-2 focus-visible:ring-foreground/30'
          {...REPLAY_PRIVATE}
        />
      </form>
    </div>
  );
}
