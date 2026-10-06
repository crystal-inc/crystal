import type { ReactNode } from 'react';

interface PropertyModeButtonProps {
  active: boolean;
  icon: ReactNode;
  onClick: () => void;
  title: string;
}

/** Compact mode toggle used beside property values in the panel gutter. */
export function PropertyModeButton({
  active,
  icon,
  onClick,
  title,
}: PropertyModeButtonProps) {
  return (
    <button
      type='button'
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={active}
      className={`flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-[var(--panel-bg)] hover:text-foreground hover:ring-1 hover:ring-inset hover:ring-[var(--panel-border)] ${
        active
          ? 'bg-primary/10 text-primary ring-1 ring-inset ring-foreground/30'
          : 'text-foreground-muted'
      }`}
      style={active ? undefined : { background: 'var(--panel-input-bg)' }}
    >
      {icon}
    </button>
  );
}
