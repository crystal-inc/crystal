import { useState } from 'react';
import type { McpServerEntry } from '@repo/api-contracts/mcp-host/client-setup';
import { Check, Copy } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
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

/**
 * As written: a line never breaks inside a word or a flag; a long one scrolls sideways. The block
 * is always as tall as its lines (a scroll bar adds to it, never covers them), so it never scrolls
 * down.
 */
function InstructionText({ text }: { readonly text: string }) {
  return (
    <pre className='overflow-x-auto overflow-y-hidden overscroll-x-contain rounded-[6px] bg-[var(--agent-setup-chip)] p-2.5 font-mono text-[11px] leading-4 whitespace-pre text-[var(--agent-setup-text)] select-text'>
      {text}
    </pre>
  );
}

/** Each app's own way, one at a time: one line, a settings entry, or the common config entry. */
export function ManualInstructions({
  entry,
  initial,
}: {
  readonly entry: McpServerEntry;
  readonly initial: ManualClient;
}) {
  const [client, setClient] = useState<ManualClient>(initial);
  const [copied, setCopied] = useState<ManualClient | null>(null);
  const copy = (what: ManualClient, text: string) =>
    navigator.clipboard.writeText(text).then(() => setCopied(what));
  const instruction = manualInstruction(client, entry);
  return (
    <div className='flex w-full flex-col gap-3'>
      <div
        role='tablist'
        aria-label='Agent app'
        // Two even rows of four, read from the left.
        className='grid grid-cols-4 gap-1.5'
      >
        {MANUAL_CLIENTS.map((option) => (
          <button
            key={option}
            type='button'
            role='tab'
            aria-selected={option === client}
            onClick={() => setClient(option)}
            className={cn(
              'flex h-7 min-w-0 items-center justify-start gap-1.5 rounded-[6px] px-2.5 text-[12px] leading-4 font-medium whitespace-nowrap outline-none focus-visible:shadow-[0_0_0_2px_var(--agent-setup-focus)]',
              option === client
                ? 'bg-[var(--agent-setup-inverse)] text-[var(--agent-setup-on-inverse)]'
                : 'bg-[var(--agent-setup-chip)] text-[var(--agent-setup-text-secondary)] hover:text-[var(--agent-setup-text)]',
            )}
          >
            <span className='shrink-0'>
              <ClientMark client={option} />
            </span>
            <span className='truncate'>{MANUAL[option].name}</span>
          </button>
        ))}
      </div>
      <div
        role='tabpanel'
        className='flex w-full flex-col gap-2 rounded-[8px] bg-[var(--agent-setup-surface)] p-[var(--agent-setup-panel-inset)] shadow-[var(--agent-setup-shadow)]'
      >
        <div className='flex items-center justify-between gap-2'>
          <span className='truncate text-[12px] leading-4 text-[var(--agent-setup-text-tertiary)]'>
            {instruction.kind === 'file'
              ? `Add to ${instruction.path}`
              : MANUAL_CAPTION[instruction.kind]}
          </span>
          <CopyButton
            copied={copied === client}
            onCopy={() => copy(client, instruction.text)}
          />
        </div>
        <InstructionText text={instruction.text} />
        {MANUAL_FOOTNOTE[instruction.kind] ? (
          <p className='text-[12px] leading-4 text-[var(--agent-setup-text-tertiary)]'>
            {MANUAL_FOOTNOTE[instruction.kind]}
          </p>
        ) : null}
      </div>
    </div>
  );
}
