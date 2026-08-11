import type { ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { useBaseFontSize } from '@/features/editor/core/variables';

const BASE_FONT_SIZE_MIN = 1;
const BASE_FONT_SIZE_MAX = 100;

interface VariablesToolbarButtonProps {
  title: string;
  onClick: () => void;
  active?: boolean;
  children: ReactNode;
}

export function VariablesToolbarButton({
  title,
  onClick,
  active,
  children,
}: VariablesToolbarButtonProps) {
  return (
    <button
      type='button'
      title={title}
      aria-label={title}
      aria-pressed={active}
      className={cn(
        'rounded-md p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30',
        active
          ? 'bg-[var(--surface-hover)] text-[var(--foreground)]'
          : 'text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]',
      )}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** Updates the per-document rem-unit resolution base. */
export function BaseFontSizeInput() {
  const [value, setValue] = useBaseFontSize();

  return (
    <input
      type='number'
      name='base-font-size'
      aria-label='Base font size in pixels'
      autoComplete='off'
      min={BASE_FONT_SIZE_MIN}
      max={BASE_FONT_SIZE_MAX}
      value={value}
      onChange={(event) => {
        const next = Number.parseFloat(event.target.value);
        if (Number.isFinite(next) && next > 0) setValue(next);
      }}
      className='h-7 w-11 rounded-md border-none bg-[var(--panel-input-bg)] px-1.5 text-center text-caption text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
      title='Base font size (px) — used for rem-unit resolution'
    />
  );
}
