import { ChevronDown } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { DASHBOARD_MENU_CLASS } from '@/features/workspace-dashboard/shared/dashboardMenu';
import {
  SURFACE_BUTTON_CLASS,
  SURFACE_BUTTON_STYLE,
} from '@/shared/app-shell/controls/surfaceButton';

export function AgentConnectionButton({
  agentName,
  statusLabel,
  action,
  disabled,
  open,
  onAction,
  onConnectionOptions,
  onRefresh,
}: {
  agentName: string;
  statusLabel: string;
  action: string;
  disabled: boolean;
  open: boolean;
  onAction(): void;
  onConnectionOptions(): void;
  onRefresh(): void;
}) {
  return (
    <div className='inline-flex rounded-[8px]' style={SURFACE_BUTTON_STYLE}>
      <button
        type='button'
        aria-label={`${statusLabel} · ${action} for ${agentName}`}
        aria-expanded={open}
        title={action}
        disabled={disabled}
        className={cn(SURFACE_BUTTON_CLASS, 'rounded-r-none focus-visible:z-10')}
        onClick={onAction}
      >
        {statusLabel}
      </button>
      <ContextMenu appearance='toolbar'>
        <ContextMenu.ButtonTrigger
          label={`Manage ${agentName}`}
          disabled={disabled}
          className={cn(
            SURFACE_BUTTON_CLASS,
            'w-8 justify-center rounded-l-none border-l border-[var(--dashboard-border-subtle)] px-0 focus-visible:z-10',
          )}
        >
          <ChevronDown size={12} aria-hidden='true' />
        </ContextMenu.ButtonTrigger>
        <ContextMenu.Content className={DASHBOARD_MENU_CLASS}>
          <ContextMenu.Item onSelect={onConnectionOptions}>
            {open ? 'Hide connection options' : 'Change connection'}
          </ContextMenu.Item>
          <ContextMenu.Item onSelect={onRefresh}>
            Refresh status
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
    </div>
  );
}
