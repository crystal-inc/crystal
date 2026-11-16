import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight, Sparks } from '@repo/ui-kit/icons';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { cn } from '@repo/ui-kit/utils/cn';

/**
 * The field a program fill or effect shows in its stack row: a program tile
 * where a paint row shows its swatch, then the program's name. When the
 * program has knobs the whole field toggles them, with a chevron at its end.
 * `trailing` sits beside the field (a fill's opacity).
 */
export function ProgramRowHeader({
  label,
  missing,
  expanded,
  onToggle,
  trailing,
}: {
  label: string;
  /** The program has no definition in the document: the name reads muted. */
  missing: boolean;
  /** Absent when there is nothing to expand. */
  expanded?: boolean;
  onToggle?: () => void;
  trailing?: ReactNode;
}) {
  const expandable = expanded !== undefined && onToggle !== undefined;
  const Chevron = expanded ? ChevronDown : ChevronRight;
  const content = (
    <>
      <span
        aria-hidden='true'
        className='flex size-[18px] shrink-0 items-center justify-center rounded-[4px] bg-foreground/[0.06] text-foreground-secondary'
      >
        <Sparks size={12} />
      </span>
      <span
        className={cn(
          'min-w-0 flex-1 truncate text-left',
          missing ? 'text-foreground-muted' : 'text-foreground',
        )}
      >
        {label}
      </span>
      {expandable ? (
        <Chevron
          size={12}
          aria-hidden='true'
          className='shrink-0 text-foreground-muted'
        />
      ) : null}
    </>
  );

  return (
    <div className='flex min-w-0 gap-1'>
      {expandable ? (
        <button
          type='button'
          aria-expanded={expanded}
          aria-label={`${label} knobs`}
          onClick={onToggle}
          className='flex min-w-0 flex-1 rounded-md text-left focus-visible:ring-2 focus-visible:ring-foreground/30 focus-visible:outline-none'
        >
          <InputRow className='min-w-0 flex-1 hover:brightness-[0.98]'>
            {content}
          </InputRow>
        </button>
      ) : (
        <InputRow className='min-w-0 flex-1'>{content}</InputRow>
      )}
      {trailing}
    </div>
  );
}
