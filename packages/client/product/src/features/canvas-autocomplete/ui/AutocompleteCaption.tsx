export function AutocompleteCaption({ left, top }: { left: number; top: number }) {
  return (
    <div
      role='status'
      aria-label='Autocomplete suggestion'
      className='pointer-events-none absolute z-20 rounded px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-foreground-secondary'
      style={{ left, top, background: 'var(--panel-input-bg)' }}
    >
      Tab · Esc
    </div>
  );
}
