/** Minimal numeric input rendered when a run-level field is MIXED.
 *  Shows a placeholder; committing calls the provided setter. */
export function MixedNumberInput({
  label,
  onCommit,
}: {
  label: string;
  onCommit: (v: number) => void;
}) {
  return (
    <div
      className="h-7 rounded-md px-2 flex items-center gap-1 text-[11px] text-foreground-secondary"
      style={{ background: 'var(--panel-input-bg)', border: '0.5px solid rgba(0,0,0,0.03)' }}
    >
      {label && <span className="text-foreground-muted shrink-0">{label}</span>}
      <input
        type="text"
        placeholder="Mixed"
        className="flex-1 min-w-0 bg-transparent border-none focus:outline-none text-right"
        onBlur={(e) => {
          const n = parseFloat(e.target.value);
          if (Number.isFinite(n)) onCommit(n);
          e.target.value = '';
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            const n = parseFloat(e.currentTarget.value);
            if (Number.isFinite(n)) onCommit(n);
            e.currentTarget.value = '';
            e.currentTarget.blur();
          }
          if (e.key === 'Escape') {
            e.currentTarget.value = '';
            e.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}
