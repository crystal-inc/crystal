import { MoreHorizontal } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { ConnectionStatusIcon } from '@/shared/components/ConnectionStatusIcon';
import { DASHBOARD_MENU_CLASS } from '@/features/workspace-dashboard/shared/dashboardMenu';
import { SettingsSwitch } from './SettingsSwitch';

export interface ConnectionControlsProps {
  status?:
    | string
    | {
        label: string;
        icon: typeof MoreHorizontal;
        detail?: string;
        showLabel?: boolean;
      };
  toggle?: {
    checked: boolean;
    disabled?: boolean;
    onChange(checked: boolean): void;
  };
  menuActions: readonly { label: string; onSelect(): void }[];
  menuDisabled?: boolean;
}

export function ConnectionControls({
  name,
  status,
  toggle,
  menuActions,
  menuDisabled,
}: ConnectionControlsProps & { name: string }) {
  const iconStatus = typeof status === 'object' ? status : undefined;
  const StatusIcon = iconStatus?.icon;
  const statusClassName =
    'text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]';
  return (
    <>
      {iconStatus?.detail && StatusIcon ? (
        <ConnectionStatusIcon
          label={`${iconStatus.label} for ${name}`}
          detail={iconStatus.detail}
          icon={StatusIcon}
          className={`${statusClassName} -mx-1`}
        />
      ) : iconStatus?.showLabel && StatusIcon ? (
        <span
          role='status'
          aria-label={`${name} ${iconStatus.label.toLowerCase()}`}
          className='flex items-center gap-1 text-[12px] leading-4 font-medium text-[var(--dashboard-text-secondary)]'
        >
          <StatusIcon size={14} aria-hidden='true' />
          {iconStatus.label}
        </span>
      ) : status ? (
        <span
          role='status'
          aria-label={iconStatus?.label}
          title={iconStatus?.label}
          className={statusClassName}
        >
          {typeof status === 'string'
            ? status
            : StatusIcon && <StatusIcon size={16} aria-hidden='true' />}
        </span>
      ) : null}
      {toggle ? <SettingsSwitch label={`Enable ${name}`} {...toggle} /> : null}
      {menuActions.length > 0 ? (
        <ContextMenu appearance='toolbar'>
          <ContextMenu.ButtonTrigger
            label={`Manage ${name}`}
            disabled={menuDisabled}
            className='flex size-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--dashboard-text-secondary)] hover:bg-[var(--dashboard-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
          >
            <MoreHorizontal size={16} aria-hidden='true' />
          </ContextMenu.ButtonTrigger>
          <ContextMenu.Content className={DASHBOARD_MENU_CLASS}>
            {menuActions.map(({ label, onSelect }) => (
              <ContextMenu.Item key={label} onSelect={onSelect}>
                {label}
              </ContextMenu.Item>
            ))}
          </ContextMenu.Content>
        </ContextMenu>
      ) : null}
    </>
  );
}
