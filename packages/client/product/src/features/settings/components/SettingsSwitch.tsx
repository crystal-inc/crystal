/**
 * An on/off setting in the dashboard's design: a pill track with a sliding knob, ink when on.
 * A `role="switch"` button, so assistive technology reads it as one.
 */
export function SettingsSwitch({
  label,
  checked,
  disabled = false,
  onChange,
}: {
  /** The accessible name; the row's visible label says the same. */
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange(checked: boolean): void;
}) {
  return (
    <button
      type='button'
      role='switch'
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className='relative inline-flex h-6 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 disabled:cursor-not-allowed disabled:opacity-50'
      style={{
        background: checked
          ? 'var(--app-switch-track-on, var(--dashboard-inverse))'
          : 'var(--app-switch-track-off, var(--dashboard-control))',
      }}
    >
      <span
        aria-hidden='true'
        className='absolute left-0.5 size-5 rounded-full shadow-[0_1px_2px_rgba(0,0,0,0.2)] transition-transform'
        style={{
          background: checked
            ? 'var(--app-switch-thumb-on, var(--dashboard-raised))'
            : 'var(--app-switch-thumb-off, var(--dashboard-raised))',
          transform: checked ? 'translateX(16px)' : 'translateX(0)',
        }}
      />
    </button>
  );
}
