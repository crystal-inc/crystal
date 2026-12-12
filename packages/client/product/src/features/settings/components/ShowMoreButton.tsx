/**
 * The control that opens the rest of a settings list and closes it again: `Show 3 more apps`,
 * `Show fewer apps`. It ends the list, with the list's own row rule above the next section.
 */
export function ShowMoreButton({
  expanded,
  count,
  noun,
  onToggle,
}: {
  readonly expanded: boolean;
  /** How many rows are hidden while collapsed. */
  readonly count: number;
  /** What the rows are, in the singular: `app`, `agent`. */
  readonly noun: string;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type='button'
      aria-expanded={expanded}
      onClick={onToggle}
      className='flex h-11 w-full items-center border-b border-[var(--dashboard-border-subtle)] text-left text-[12px] font-medium leading-4 text-[var(--dashboard-text-secondary)] hover:text-[var(--dashboard-text)] focus-visible:outline-none focus-visible:underline'
    >
      {expanded
        ? `Show fewer ${noun}s`
        : `Show ${count} more ${count === 1 ? noun : `${noun}s`}`}
    </button>
  );
}
