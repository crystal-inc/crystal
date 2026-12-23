import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight } from '@repo/ui-kit/icons';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { cn } from '@repo/ui-kit/utils/cn';

/**
 * The field a program fill or effect shows in its stack row: the program's
 * name, starting where the other fields' text does. When the program has knobs
 * its name toggles them, with a chevron after it.
 * `trailing` closes the field (a fill's opacity).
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
    <InputRow className='min-w-0'>
      {expandable ? (
        <button
          type='button'
          aria-expanded={expanded}
          aria-label={`${label} knobs`}
          onClick={onToggle}
          className='flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-sm focus-visible:ring-2 focus-visible:ring-foreground/30 focus-visible:outline-none'
        >
          {content}
        </button>
      ) : (
        <div className='flex min-w-0 flex-1 items-center gap-1.5'>
          {content}
        </div>
      )}
      {trailing}
    </InputRow>
  );
}
