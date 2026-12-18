import { useId, useState } from 'react';
import type { McpServerEntry } from '@repo/api-contracts/mcp-host/client-setup';
import { Check, Copy, X } from '@repo/ui-kit/icons';
import { IconRail, IconRailItem } from '@/shared/components/IconRail';
import { ClientMark, MANUAL } from './agentApps';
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

function CopyButton({
  copied,
  onCopy,
}: {
  readonly copied: boolean;
  readonly onCopy: () => void;
}) {
  return (
    <button
      type='button'
      onClick={onCopy}
      className='flex h-6 shrink-0 items-center gap-1 rounded-[5px] bg-[var(--agent-setup-chip)] px-2 text-[12px] leading-4 font-medium text-[var(--agent-setup-text)] outline-none focus-visible:shadow-[0_0_0_2px_var(--agent-setup-focus)]'
    >
      {copied ? (
        <Check aria-hidden='true' className='size-3' />
      ) : (
        <Copy aria-hidden='true' className='size-3' />
      )}
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

/** The general entry point offers the whole picker. A specific app goes straight to its panel. */
export function ManualInstructions({
  entry,
  initial,
  onClose,
}: {
  readonly entry: McpServerEntry;
  readonly initial: ManualClient;
  readonly onClose?: () => void;
}) {
  const [client, setClient] = useState(initial);
  const panelId = useId();
  return (
    <div className='flex h-[clamp(180px,calc(100dvh-140px),232px)] w-full overflow-hidden rounded-[8px] bg-[var(--agent-setup-surface)] shadow-[var(--agent-setup-shadow)]'>
      <IconRail label='Agent app' role='tablist'>
        {MANUAL_CLIENTS.map((option) => (
          <IconRailItem
            key={option}
            name={MANUAL[option].name}
            panelId={panelId}
            selected={option === client}
            onSelect={() => setClient(option)}
          >
            <ClientMark client={option} />
          </IconRailItem>
        ))}
      </IconRail>
      <div
        key={client}
        id={panelId}
        role='tabpanel'
        aria-label={MANUAL[client].name}
        className='flex min-w-0 flex-1 flex-col overflow-y-auto py-3 pr-3 pl-4'
      >
        <ManualInstructionPanel
          onClose={onClose}
          name={MANUAL[client].name}
          instruction={manualInstruction(client, entry)}
        />
      </div>
    </div>
  );
}

export function ManualInstructionPanel({
  name,
  instruction,
  onClose,
}: {
  readonly onClose?: () => void;
  readonly name: string;
  readonly instruction: ManualInstruction;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className='flex min-w-0 flex-col gap-3'>
      <div className='flex items-center justify-between gap-3'>
        <div className='flex min-w-0 flex-col gap-0.5'>
          <h3 className='text-[13px] leading-5 font-medium text-[var(--agent-setup-text)]'>
            {name}
          </h3>
          <span className='text-[12px] leading-4 text-[var(--agent-setup-text-tertiary)] [overflow-wrap:anywhere]'>
            {instruction.kind === 'file'
              ? `Add to ${instruction.path}`
              : MANUAL_CAPTION[instruction.kind]}
          </span>
        </div>
        <div className='flex shrink-0 items-center gap-1'>
          <CopyButton
            copied={copied}
            onCopy={() =>
              void navigator.clipboard
                .writeText(instruction.text)
                .then(() => setCopied(true))
            }
          />
          {onClose ? (
            <button
              type='button'
              aria-label='Close'
              onClick={onClose}
              className='flex size-6 items-center justify-center rounded-[5px] text-[var(--agent-setup-text-tertiary)] hover:bg-[var(--agent-setup-chip)] focus-visible:ring-2 focus-visible:ring-[var(--agent-setup-focus)]'
            >
              <X aria-hidden='true' size={16} />
            </button>
          ) : null}
        </div>
      </div>
      <pre className='shrink-0 rounded-[8px] bg-[var(--agent-setup-chip)] p-3 font-mono text-[12px] leading-[18px] whitespace-pre-wrap text-[var(--agent-setup-text)] select-text [overflow-wrap:anywhere]'>
        {instruction.text}
      </pre>
      {MANUAL_FOOTNOTE[instruction.kind] ? (
        <p className='text-[12px] leading-4 text-[var(--agent-setup-text-tertiary)]'>
          {MANUAL_FOOTNOTE[instruction.kind]}
        </p>
      ) : null}
    </div>
  );
}
