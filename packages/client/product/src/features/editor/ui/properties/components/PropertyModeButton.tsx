import { Tooltip } from '@repo/ui-kit/overlays';
import type { ReactNode } from 'react';
import { PANEL_TOGGLE_ACTIVE_CLASS } from './PanelToggleButton';

interface PropertyModeButtonProps {
  active: boolean;
  icon: ReactNode;
  onClick: () => void;
  label: string;
}

/** Compact mode toggle used beside property values in the panel gutter. */
export function PropertyModeButton({
  active,
  icon,
  onClick,
  label,
}: PropertyModeButtonProps) {
  return (
    <Tooltip label={label} size='compact'>
      <button
        type='button'
        onClick={onClick}
        aria-label={label}
        aria-pressed={active}
        className={`flex size-control shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-[var(--panel-bg)] hover:text-foreground hover:ring-1 hover:ring-inset hover:ring-[var(--panel-border)] ${
          active ? PANEL_TOGGLE_ACTIVE_CLASS : 'text-foreground-muted'
        }`}
        style={active ? undefined : { background: 'var(--panel-input-bg)' }}
      >
        {icon}
      </button>
    </Tooltip>
  );
}
