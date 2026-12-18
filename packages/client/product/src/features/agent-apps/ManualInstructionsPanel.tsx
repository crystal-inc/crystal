import { useState } from 'react';
import type {
  McpServerEntry,
  McpSetupClient,
} from '@repo/api-contracts/mcp-host/client-setup';
import { Check, ChevronLeft, ChevronRight, Copy, X } from '@repo/ui-kit/icons';
import { ClientMark, manualApp } from './agentApps';
import {
  MANUAL_CLIENTS,
  manualInstruction,
  type ManualClient,
  type ManualInstruction,
} from './manualInstructions';

/*
 * Drawn on the setup's own tokens (`--agent-setup-*`); each surface that shows it maps them onto
 * its own colours (`.onboarding-surface`, `.agent-setup-dashboard`).
 */

const MANUAL_CAPTION: Readonly<Record<ManualInstruction['kind'], string>> = {
  command: 'Run in Terminal',
  file: '',
  config: 'Add to your app’s MCP config',
};

const MANUAL_FOOTNOTE: Readonly<Record<ManualInstruction['kind'], string>> = {
  command: '',
  file: 'Add it beside any servers already there, then restart the app.',
  config:
    'Your app may use a different format for its config. Check its documentation and adjust as needed.',
};

export const MANUAL_SETUP_WIDTH = 'w-[400px] max-w-[calc(100vw-32px)]';

export type ManualPanel = {
  readonly client: McpSetupClient | 'other';
  readonly instruction: ManualInstruction;
};

const focusStyle =
  'outline-none focus-visible:shadow-[0_0_0_2px_var(--agent-setup-focus)]';

/** A row opens its own instructions directly. General setup starts with the app chooser. */
export function ManualInstructions({
  entry,
  panel,
  onBack,
  onClose,
}: {
  readonly entry: McpServerEntry;
  readonly panel?: ManualPanel | null;
  readonly onBack?: () => void;
  readonly onClose?: () => void;
}) {
  const [selection, setSelection] = useState<{
    client: ManualClient;
    showInstructions: boolean;
  } | null>(null);
  const selected = selection?.showInstructions ? selection.client : null;
  const detail =
    panel ??
    (selected && {
      client: selected,
      instruction: manualInstruction(selected, entry),
    });
  const back = selected
    ? () => setSelection({ client: selected, showInstructions: false })
    : onBack;
  const close = onClose && (
    <button
      type='button'
      aria-label='Close'
      onClick={onClose}
      className={`-mr-1 flex size-7 shrink-0 items-center justify-center rounded-md text-[var(--agent-setup-text-tertiary)] hover:bg-[var(--agent-setup-chip)] ${focusStyle}`}
    >
      <X aria-hidden='true' size={16} />
    </button>
  );
  return (
    <div className='flex max-h-[calc(100dvh-32px)] w-full flex-col gap-2 overflow-y-auto rounded-xl bg-[var(--agent-setup-surface)] px-3.5 pt-3 pb-3.5 text-[13px] leading-[18px] text-[var(--agent-setup-text)] shadow-[var(--agent-setup-shadow)]'>
      <div className='flex min-h-7 shrink-0 items-center justify-between gap-2'>
        {detail ? (
          <div className='flex items-center gap-2'>
            {back && (
              <button
                type='button'
                aria-label='Back to apps'
                autoFocus
                className={`-mr-1 -ml-1.5 flex size-7 items-center justify-center rounded-md hover:bg-[var(--agent-setup-chip)] ${focusStyle}`}
                onClick={back}
              >
                <ChevronLeft aria-hidden='true' size={15} />
              </button>
            )}
            <ClientMark client={detail.client} />
            <h3 className='font-semibold'>{manualApp(detail.client).name}</h3>
          </div>
        ) : (
          <h3 className='font-semibold'>Choose an app</h3>
        )}
        {close}
      </div>
      {detail ? (
        <ManualInstructionPanel instruction={detail.instruction} />
      ) : (
        <div className='grid grid-cols-2 gap-1 [@media(max-width:340px)]:grid-cols-1'>
          {MANUAL_CLIENTS.map((client) => (
            <button
              type='button'
              key={client}
              autoFocus={selection?.client === client}
              onClick={() => setSelection({ client, showInstructions: true })}
              className={`flex h-9 items-center gap-2 rounded-lg border border-[var(--agent-setup-border-subtle)] px-2 font-medium hover:bg-[var(--agent-setup-chip)] ${focusStyle}`}
            >
              <ClientMark client={client} />
              {manualApp(client).name}
              <ChevronRight
                className='ml-auto text-[var(--agent-setup-text-tertiary)]'
                size={14}
                aria-hidden='true'
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ManualInstructionPanel({
  instruction,
}: {
  readonly instruction: ManualInstruction;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <>
      <span className='text-[12px] leading-4 text-[var(--agent-setup-text-tertiary)] [overflow-wrap:anywhere]'>
        {instruction.kind === 'file'
          ? `Add to ${instruction.path}`
          : MANUAL_CAPTION[instruction.kind]}
      </span>
      <pre className='max-h-[236px] shrink-0 overflow-y-auto rounded-lg bg-[var(--agent-setup-chip)] p-3 font-mono text-[12px] leading-[18px] whitespace-pre-wrap select-text [overflow-wrap:anywhere]'>
        {instruction.text}
      </pre>
      {MANUAL_FOOTNOTE[instruction.kind] && (
        <p className='text-[12px] leading-4 text-[var(--agent-setup-text-tertiary)]'>
          {MANUAL_FOOTNOTE[instruction.kind]}
        </p>
      )}
      <button
        type='button'
        onClick={() =>
          void navigator.clipboard
            ?.writeText(instruction.text)
            .then(() => setCopied(true))
            .catch(() => setCopied(false))
        }
        className={`mt-1 flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md bg-[var(--agent-setup-inverse)] text-[12px] font-medium text-[var(--agent-setup-on-inverse)] hover:opacity-90 ${focusStyle}`}
      >
        {copied ? (
          <Check aria-hidden='true' size={14} />
        ) : (
          <Copy aria-hidden='true' size={14} />
        )}
        {copied
          ? 'Copied'
          : instruction.kind === 'command'
            ? 'Copy command'
            : 'Copy configuration'}
      </button>
    </>
  );
}
