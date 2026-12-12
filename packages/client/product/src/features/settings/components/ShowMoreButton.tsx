import { cn } from '@repo/ui-kit/utils/cn';

/**
 * The control that opens the rest of a settings list and closes it again: `Show 3 more apps`,
 * `Show fewer apps`. It ends the list, with the list's own row rule above the next section.
 */
export function ShowMoreButton({
  expanded,
  count,
  noun,
  trailingRule = true,
  onToggle,
}: {
  readonly expanded: boolean;
  /** How many rows are hidden while collapsed. */
  readonly count: number;
  /** What the rows are, in the singular: `app`, `agent`. */
  readonly noun: string;
  /** The rule under the control, which separates it from what follows; off when it ends a card. */
  readonly trailingRule?: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type='button'
      aria-expanded={expanded}
      onClick={onToggle}
      className={cn(
        'flex h-11 w-full items-center text-left text-[12px] font-medium leading-4 text-[var(--dashboard-text-secondary)] hover:text-[var(--dashboard-text)] focus-visible:outline-none focus-visible:underline',
        trailingRule && 'border-b border-[var(--dashboard-border-subtle)]',
      )}
    >
      {expanded
        ? `Show fewer ${noun}s`
        : `Show ${count} more ${count === 1 ? noun : `${noun}s`}`}
    </button>
  );
}
