import { ChevronDown } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { DASHBOARD_MENU_CLASS } from '@/features/workspace-dashboard/shared/dashboardMenu';
import { StatusPill } from './StatusPill';

const SEGMENT_CLASS =
  'transition-colors hover:brightness-95 dark:hover:brightness-110 disabled:opacity-50 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30';

export function AgentConnectionButton({
  agentName,
  status,
  action,
  disabled,
  open,
  onAction,
  onConnectionOptions,
  onRefresh,
}: {
  agentName: string;
  status: { label: string; className: string };
  action: string;
  disabled: boolean;
  open: boolean;
  onAction(): void;
  onConnectionOptions(): void;
  onRefresh(): void;
}) {
  return (
    <div className='inline-flex'>
      <button
        type='button'
        aria-label={`${status.label} · ${action} for ${agentName}`}
        aria-expanded={open}
        title={action}
        disabled={disabled}
        className={cn('rounded-l-full', SEGMENT_CLASS)}
        onClick={onAction}
      >
        <StatusPill
          label={status.label}
          className={cn(status.className, 'rounded-r-none')}
        />
      </button>
      <ContextMenu appearance='toolbar'>
        <ContextMenu.ButtonTrigger
          label={`Manage ${agentName}`}
          disabled={disabled}
          className={cn(
            'flex h-[22px] w-6 items-center justify-center rounded-r-full border-l border-current/20',
            status.className,
            SEGMENT_CLASS,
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
