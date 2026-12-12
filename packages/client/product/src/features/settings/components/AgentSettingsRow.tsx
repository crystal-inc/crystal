import type { ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  SURFACE_BUTTON_CLASS,
  SURFACE_BUTTON_STYLE,
} from '@/shared/app-shell/controls/surfaceButton';
import { TerminalLoginNotice } from '@/features/ai-agent/ui/TerminalLoginNotice';
import { StatusPill } from './StatusPill';

/**
 * One agent's row in Settings → Agents: mark, name, company, a status pill and one button. It is
 * the summary of its `ProviderConnector`, so the whole row is one target.
 */
export function AgentSettingsRow({
  mark,
  name,
  company,
  status,
  action,
}: {
  readonly mark: ReactNode;
  readonly name: string;
  /** The company, or the registry's description of an ACP agent; left out when there is none. */
  readonly company?: string;
  readonly status?: { readonly label: string; readonly className: string };
  readonly action?: {
    readonly label: string;
    readonly disabled?: boolean;
    /** Rows inside a connector summary leave this to the summary. */
    readonly onClick?: () => void;
  };
}) {
  const row = (
    <div className='flex items-center justify-between gap-4 py-4'>
      <div className='flex min-w-0 flex-1 items-center gap-3'>
        {mark}
        <div className='flex min-w-0 flex-col gap-0.5'>
          <h2 className='text-[13px] font-medium leading-5 text-[var(--dashboard-text)]'>
            {name}
          </h2>
          {company ? (
            <p className='truncate text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
              {company}
            </p>
          ) : null}
        </div>
      </div>
      <div className='flex shrink-0 items-center gap-3'>
        {status ? <StatusPill {...status} /> : null}
        {action?.onClick ? (
          <button
            type='button'
            disabled={action.disabled}
            onClick={action.onClick}
            className={SURFACE_BUTTON_CLASS}
            style={SURFACE_BUTTON_STYLE}
          >
            {action.label}
          </button>
        ) : action ? (
          <span
            aria-disabled={action.disabled || undefined}
            className={cn(
              SURFACE_BUTTON_CLASS,
              action.disabled && 'opacity-50',
            )}
            style={SURFACE_BUTTON_STYLE}
          >
            {action.label}
          </span>
        ) : null}
      </div>
    </div>
  );
  return row;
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
