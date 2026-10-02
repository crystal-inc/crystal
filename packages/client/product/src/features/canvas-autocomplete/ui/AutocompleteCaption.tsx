export function AutocompleteCaption({
  left,
  top,
  summary,
}: {
  left: number;
  top: number;
  summary: string;
}) {
  return (
    <div
      role='status'
      aria-label={`${summary}. Tab to accept. Escape to dismiss.`}
      className='pointer-events-none absolute z-20 flex gap-2 rounded px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-foreground-secondary'
      style={{ left, top, background: 'var(--panel-input-bg)' }}
    >
      <span>{summary}</span>
      <span>Tab · Esc</span>
    </div>
  );
}
