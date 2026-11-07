import { useCallback, useState } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import type { OnboardingChoice } from '../onboarding.definition';

/** One answer row: icon, label, a short detail and its number key. */
export function OnboardingOption({
  choice,
  shortcut,
  selected,
  disabled,
  onSelect,
}: {
  readonly choice: OnboardingChoice;
  readonly shortcut: number;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onSelect: () => void;
}) {
  const Icon = choice.icon;
  const [measureRef, size] = useBoxSize(selected);
  return (
    <button
      ref={measureRef}
      type='button'
      role='radio'
      aria-checked={selected}
      // What a marquee on the onboarding canvas finds and selects.
      data-onboarding-choice={choice.value}
      aria-keyshortcuts={String(shortcut)}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        'relative flex h-11 w-full items-center gap-3 rounded-[8px] bg-[var(--onboarding-surface)] px-3 text-left',
        'transition-[box-shadow] duration-[var(--duration-fast,120ms)] outline-none',
        'focus-visible:shadow-[0_0_0_2px_var(--onboarding-focus)]',
        selected
          ? 'shadow-[0_0_0_1px_var(--selection),var(--onboarding-shadow)]'
          : 'shadow-[var(--onboarding-shadow)] hover:bg-[var(--onboarding-hover)]',
      )}
    >
      <Icon
        aria-hidden='true'
        className='size-4 shrink-0 text-[var(--onboarding-text-secondary)]'
      />
      <span className='flex min-w-0 flex-1 items-baseline gap-2 text-[13px] leading-[18px]'>
        <span className='shrink-0 font-medium text-[var(--onboarding-text)]'>
          {choice.label}
        </span>
        <span className='truncate text-[var(--onboarding-text-tertiary)]'>
          {choice.detail}
        </span>
      </span>
      <kbd
        aria-hidden='true'
        className={cn(
          'flex size-5 shrink-0 items-center justify-center rounded-[4px] font-sans text-[11px] leading-[14px] font-medium',
          selected
            ? 'bg-[var(--selection)] text-[var(--white)]'
            : 'bg-[var(--onboarding-chip)] text-[var(--onboarding-text-secondary)]',
        )}
      >
        {shortcut}
      </kbd>
      {selected ? <SelectionChrome size={size} /> : null}
    </button>
  );
}

const HANDLE_CLASS_NAME =
  'absolute size-2 bg-[var(--white)] shadow-[inset_0_0_0_1px_var(--selection)]';

/**
 * The selected answer is marked the way the canvas marks a selected element: corner handles on
 * its outline and its size beside it, so "chosen" reads exactly as it will in the editor.
 */
function SelectionChrome({ size }: { readonly size: BoxSize | null }) {
  return (
    <span aria-hidden='true' className='pointer-events-none absolute inset-0'>
      <span className={cn(HANDLE_CLASS_NAME, '-top-1 -left-1')} />
      <span className={cn(HANDLE_CLASS_NAME, '-top-1 -right-1')} />
      <span className={cn(HANDLE_CLASS_NAME, '-bottom-1 -left-1')} />
      <span className={cn(HANDLE_CLASS_NAME, '-right-1 -bottom-1')} />
      {size ? (
        <span className='absolute top-1/2 left-[calc(100%+12px)] -translate-y-1/2 text-[11px] leading-[14px] font-medium whitespace-nowrap text-[var(--selection)]'>
          {size.width} × {size.height}
        </span>
      ) : null}
    </span>
  );
}

interface BoxSize {
  readonly width: number;
  readonly height: number;
}

/** The element's rounded size, followed while `active`; null otherwise. */
function useBoxSize(
  active: boolean,
): readonly [
  (element: HTMLElement | null) => (() => void) | undefined,
  BoxSize | null,
] {
  const [value, setValue] = useState<BoxSize | null>(null);
  const ref = useCallback(
    (element: HTMLElement | null) => {
      if (!active || !element || typeof ResizeObserver === 'undefined')
        return undefined;
      const measure = () => {
        const width = Math.round(element.offsetWidth);
        const height = Math.round(element.offsetHeight);
        setValue((previous) =>
          previous?.width === width && previous.height === height
            ? previous
            : { width, height },
        );
      };
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      return () => observer.disconnect();
    },
    [active],
  );
  return [ref, active ? value : null];
}
