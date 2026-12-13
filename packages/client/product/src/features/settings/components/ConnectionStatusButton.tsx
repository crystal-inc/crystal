import { ChevronDown } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { DASHBOARD_MENU_CLASS } from '@/features/workspace-dashboard/shared/dashboardMenu';
import {
  SURFACE_BUTTON_CLASS,
  SURFACE_BUTTON_STYLE,
} from '@/shared/app-shell/controls/surfaceButton';

type ConnectionAction = { label: string; onSelect(): void };

export interface ConnectionStatusControl {
  statusLabel: string;
  primaryAction: ConnectionAction;
  menuActions: readonly ConnectionAction[];
  disabled?: boolean;
  expanded?: boolean;
}

export function ConnectionStatusButton({
  name,
  statusLabel,
  primaryAction,
  menuActions,
  disabled,
  expanded,
}: ConnectionStatusControl & { name: string }) {
  return (
    <div className='inline-flex rounded-[8px]' style={SURFACE_BUTTON_STYLE}>
      <button
        type='button'
        aria-label={`${statusLabel} · ${primaryAction.label} for ${name}`}
        aria-expanded={expanded}
        title={primaryAction.label}
        disabled={disabled}
        className={cn(
          SURFACE_BUTTON_CLASS,
          'rounded-r-none focus-visible:z-10',
        )}
        onClick={primaryAction.onSelect}
      >
        {statusLabel}
      </button>
      <ContextMenu appearance='toolbar'>
        <ContextMenu.ButtonTrigger
          label={`Manage ${name}`}
          disabled={disabled}
          className={cn(
            SURFACE_BUTTON_CLASS,
            'w-8 justify-center rounded-l-none border-l border-[var(--dashboard-border-subtle)] px-0 focus-visible:z-10',
          )}
        >
          <ChevronDown size={12} aria-hidden='true' />
        </ContextMenu.ButtonTrigger>
        <ContextMenu.Content className={DASHBOARD_MENU_CLASS}>
          {menuActions.map(({ label, onSelect }) => (
            <ContextMenu.Item key={label} onSelect={onSelect}>
              {label}
            </ContextMenu.Item>
          ))}
        </ContextMenu.Content>
      </ContextMenu>
    </div>
  );
}
