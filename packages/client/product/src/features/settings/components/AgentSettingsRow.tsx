import type { MouseEvent, ReactNode } from 'react';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  SURFACE_BUTTON_CLASS,
  SURFACE_BUTTON_STYLE,
} from '@/shared/app-shell/controls/surfaceButton';
import { CommandChip } from '@/features/ai-agent/ui/CommandChip';

/**
 * One agent's row in Settings → Agents: mark, name, company, a status pill and one button. It is
 * the summary of its `ProviderConnector`, so the whole row opens the connection methods; a button
 * with its own `onClick` acts instead and leaves the row as it is. A command shows a terminal
 * line below the row, for an agent that signs in only there.
 */
export function AgentSettingsRow({
  mark,
  name,
  company,
  status,
  action,
  terminalCommand,
}: {
  readonly mark: ReactNode;
  readonly name: string;
  readonly company: string;
  readonly status: { readonly label: string; readonly className: string };
  /** `onClick` makes it a real button; without it the row's own click does the work. */
  readonly action?: {
    readonly label: string;
    readonly disabled?: boolean;
    readonly onClick?: () => void;
  };
  readonly terminalCommand?: string;
}) {
  const row = (
    <div className='flex flex-wrap items-center justify-between gap-4 py-4'>
      <div className='flex min-w-0 items-center gap-3'>
        {mark}
        <div className='flex min-w-0 flex-col gap-0.5'>
          <h2 className='text-[13px] font-medium leading-5 text-[var(--dashboard-text)]'>
            {name}
          </h2>
          <p className='text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
            {company}
          </p>
        </div>
      </div>
      <div className='flex items-center gap-3'>
        <span
          role='status'
          className={cn(
            'flex h-[22px] items-center gap-1.5 rounded-full px-2 text-[11px] font-medium leading-4',
            status.className,
          )}
        >
          <span
            aria-hidden='true'
            className='size-1.5 rounded-full bg-current'
          />
          {status.label}
        </span>
        {action?.onClick ? (
          <button
            type='button'
            disabled={action.disabled}
            className={SURFACE_BUTTON_CLASS}
            style={SURFACE_BUTTON_STYLE}
            onClick={(event: MouseEvent) => {
              // The button sits in the row's <summary>: it must not also open the row.
              event.preventDefault();
              event.stopPropagation();
              action.onClick?.();
            }}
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
  if (!terminalCommand) return row;
  return (
    <>
      {row}
      <div className='command-chip-on-dashboard -mt-2 pb-4'>
        <InlineNotice appearance='plain' severity='info'>
          Run <CommandChip command={terminalCommand} /> in your terminal.
        </InlineNotice>
      </div>
    </>
  );
}
