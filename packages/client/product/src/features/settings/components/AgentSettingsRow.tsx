import type { ReactNode } from 'react';
import {
  SURFACE_BUTTON_CLASS,
  SURFACE_BUTTON_STYLE,
} from '@/shared/app-shell/controls/surfaceButton';
import { TerminalLoginNotice } from '@/features/ai-agent/ui/TerminalLoginNotice';
import {
  ConnectionStatusButton,
  type ConnectionStatusControl,
} from './ConnectionStatusButton';

/**
 * One agent or MCP server row in Settings → Agents.
 */
export function AgentSettingsRow({
  mark,
  name,
  description,
  status,
  action,
  connection,
}: {
  readonly mark: ReactNode;
  readonly name: string;
  readonly description?: string;
  readonly status?: string;
  readonly connection?: ConnectionStatusControl;
  readonly action?: {
    readonly label: string;
    readonly disabled?: boolean;
    readonly onClick: () => void;
  };
}) {
  return (
    <div className='flex items-center justify-between gap-4 py-4'>
      <div className='flex min-w-0 flex-1 items-center gap-3'>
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
        {connection ? (
          <ConnectionStatusButton name={name} {...connection} />
        ) : status ? (
          <span
            role='status'
            className='text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'
          >
            {status}
          </span>
        ) : null}
        {action ? (
          <button
            type='button'
            disabled={action.disabled}
            onClick={action.onClick}
            className={SURFACE_BUTTON_CLASS}
            style={SURFACE_BUTTON_STYLE}
          >
            {action.label}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The line under a row whose agent signs in only in a terminal. It sits beside the row's
 * `<details>`, not in it, so it shows while the row is collapsed; its spacing is the connector
 * slot's (`mt-2`, `mb-5`, `max-w-[380px]`).
 */
export function AgentTerminalLine({ command }: { readonly command: string }) {
  return (
    <TerminalLoginNotice
      command={command}
      className='mt-2 mb-5 max-w-[380px] text-caption text-foreground-muted'
    />
  );
}
