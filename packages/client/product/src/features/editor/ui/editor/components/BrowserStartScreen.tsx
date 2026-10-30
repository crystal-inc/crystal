import { useState } from 'react';
import {
  InsertPage,
  PickElement,
  Search,
  type IconComponent,
} from '@repo/ui-kit/icons';
import { useDeferredAutoFocus } from '@repo/ui-kit/hooks';
import { WORK_SURFACE_TRAY_RADIUS } from '@/shared/app-shell/metrics';

interface Feature {
  readonly title: string;
  readonly icon: IconComponent;
  readonly shortcut?: string;
}

const FEATURES: readonly Feature[] = [
  { title: 'Insert page', icon: InsertPage },
  { title: 'Select element', icon: PickElement, shortcut: '⇧⌘C' },
];

/** The flat tray the search card rests on, as the AI prompt's does. */
const TRAY_STYLE = {
  background: 'var(--app-prompt-tray-bg)',
  borderRadius: WORK_SURFACE_TRAY_RADIUS,
} as const;

/** The white card, with the edge every editor surface carries. */
const CARD_STYLE = {
  background: 'var(--app-surface-bg)',
  boxShadow: 'var(--app-contour-shadow)',
  borderRadius: WORK_SURFACE_TRAY_RADIUS,
} as const;

/**
 * An empty browser tab, built like the AI prompt: on the browser's own
 * surface, one search card to go somewhere, and on the tray beneath it what the browser
 * can then do with the page.
 */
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
        className='flex w-full max-w-[480px] flex-col'
        style={TRAY_STYLE}
        onSubmit={(event) => {
          event.preventDefault();
          if (value.trim()) onGo(value);
        }}
      >
        <label className='relative block' style={CARD_STYLE}>
          <span className='sr-only'>Search or enter a URL</span>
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
            placeholder='Search or enter a URL'
            value={value}
            onChange={(event) => setValue(event.target.value)}
            className='h-12 w-full bg-transparent pr-4 pl-11 text-title text-foreground outline-none placeholder:text-foreground/40'
          />
        </label>
        <ul
          aria-label='What you can do with a page'
          className='flex h-9 min-w-0 items-center gap-3 px-3'
        >
          {FEATURES.map(({ title, icon: Icon, shortcut }) => (
            <li
              key={title}
              className='flex min-w-0 items-center gap-1.5 text-label font-[420] whitespace-nowrap text-app-label-faint'
            >
              <Icon size={14} aria-hidden='true' className='shrink-0' />
              <span className='truncate'>{title}</span>
              {shortcut ? (
                <kbd className='font-sans text-app-label-faint'>{shortcut}</kbd>
              ) : null}
            </li>
          ))}
        </ul>
      </form>
    </div>
  );
}
