import type { ReactNode } from 'react';
import { PANEL_TOGGLE_ACTIVE_CLASS } from './PanelToggleButton';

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
      className={`flex size-control shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-[var(--panel-bg)] hover:text-foreground hover:ring-1 hover:ring-inset hover:ring-[var(--panel-border)] ${
        active ? PANEL_TOGGLE_ACTIVE_CLASS : 'text-foreground-muted'
      }`}
      style={active ? undefined : { background: 'var(--panel-input-bg)' }}
    >
      {icon}
    </button>
  );
}
