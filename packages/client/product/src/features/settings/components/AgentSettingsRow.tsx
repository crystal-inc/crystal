import type { ReactNode } from 'react';
import {
  SURFACE_BUTTON_CLASS,
  SURFACE_BUTTON_STYLE,
} from '@/shared/app-shell/controls/surfaceButton';
import {
  ConnectionControls,
  type ConnectionControlsProps,
} from './ConnectionControls';

/**
 * One agent or MCP server row in Settings → Agents.
 */
export function AgentSettingsRow({
  mark,
  name,
  description,
  beforeAction,
  action,
  connection,
}: {
  readonly mark?: ReactNode;
  readonly name: string;
  readonly description?: ReactNode;
  readonly connection?: ConnectionControlsProps;
  readonly beforeAction?: ReactNode;
  readonly action?: {
    readonly label: string;
    readonly accessibleLabel?: string;
    readonly disabled?: boolean;
    readonly opensDialog?: boolean;
    readonly onClick: () => void;
  };
}) {
  return (
    <div className='flex items-center justify-between gap-4 py-4'>
      <div className='flex min-w-0 flex-1 items-center gap-3 text-[var(--dashboard-text-secondary)]'>
        {mark}
        <div className='flex min-w-0 flex-col gap-0.5'>
          <h2 className='text-[13px] font-medium leading-5 text-[var(--dashboard-text)]'>
            {name}
          </h2>
          {description ? (
            <p className='truncate text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
              {description}
            </p>
          ) : null}
        </div>
      </div>
      <div className='flex shrink-0 items-center gap-3'>
        {beforeAction}
        {action ? (
          <button
            type='button'
            aria-label={action.accessibleLabel}
            aria-haspopup={action.opensDialog ? 'dialog' : undefined}
            disabled={action.disabled}
            onClick={action.onClick}
            className={SURFACE_BUTTON_CLASS}
            style={SURFACE_BUTTON_STYLE}
          >
            {action.label}
          </button>
        ) : null}
        {connection ? <ConnectionControls name={name} {...connection} /> : null}
      </div>
    </div>
  );
}
