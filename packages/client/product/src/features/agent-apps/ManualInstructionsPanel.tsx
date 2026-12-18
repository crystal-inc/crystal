import { useId, useState, type ReactNode } from 'react';
import type {
  McpServerEntry,
  McpSetupClient,
} from '@repo/api-contracts/mcp-host/client-setup';
import { Check, ChevronLeft, Copy, X } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { notify } from '@repo/ui-kit/feedback/notify';
import {
  moveFocusWithArrows,
  NAV_ITEM_ATTRIBUTE,
} from '@/shared/components/arrowNavigation';
import { ClientMark, manualApp } from './agentApps';
import {
  MANUAL_CLIENTS,
  manualInstruction,
  type ManualClient,
  type ManualInstruction,
} from './manualInstructions';

export const MANUAL_SETUP_WIDTH = 'w-[568px] max-w-[calc(100vw-32px)]';

export type ManualPanel = {
  readonly client: McpSetupClient | 'other';
  readonly instruction: ManualInstruction;
};

const focusStyle =
  'outline-none focus-visible:shadow-[0_0_0_2px_var(--agent-setup-focus)]';
const iconButton = `flex size-7 shrink-0 items-center justify-center rounded-md text-[var(--agent-setup-text-tertiary)] hover:bg-[var(--agent-setup-chip)] ${focusStyle}`;

function AppList({
  selected,
  onSelect,
  panelId,
}: {
  readonly selected: ManualClient;
  readonly onSelect: (client: ManualClient) => void;
  readonly panelId: string;
}) {
  return (
    <div
      role='tablist'
      aria-label='Choose an app'
      aria-orientation='vertical'
      onKeyDown={moveFocusWithArrows}
      className='flex w-14 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-[var(--agent-setup-border-subtle)] bg-[color-mix(in_srgb,var(--agent-setup-chip)_64%,var(--agent-setup-surface))] px-2.5 py-4 [scrollbar-width:none] @min-[520px]:w-44'
    >
      <span
        aria-hidden='true'
        className='mb-2.5 hidden px-2.5 text-[12px] leading-5 font-medium text-[var(--agent-setup-text-tertiary)] @min-[520px]:block'
      >
        Choose an app
      </span>
      {MANUAL_CLIENTS.map((client) => {
        const name = manualApp(client).name;
        const active = selected === client;
        return (
          <button
            key={client}
            type='button'
            role='tab'
            aria-label={name}
            title={name}
            aria-selected={active}
            aria-controls={panelId}
            tabIndex={active ? 0 : -1}
            {...{ [NAV_ITEM_ATTRIBUTE]: '' }}
            onClick={() => onSelect(client)}
            className={cn(
              'flex h-[35px] shrink-0 items-center justify-center gap-2.5 rounded-[7px] @min-[520px]:justify-start @min-[520px]:px-2.5',
              active
                ? 'bg-[var(--agent-setup-surface)] font-medium shadow-[0_0_1px_#0002,0_1px_3px_#0001]'
                : 'text-[var(--agent-setup-text-tertiary)] hover:bg-[var(--agent-setup-border-subtle)] hover:text-[var(--agent-setup-text)]',
              focusStyle,
            )}
          >
            <ClientMark client={client} />
            <span className='hidden @min-[520px]:inline'>{name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Direct links already identify an app. The shared picker keeps all choices beside the instructions. */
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
  const [selected, setSelected] = useState<ManualClient>(MANUAL_CLIENTS[0]);
  const panelId = useId();
  const client = panel?.client ?? selected;
  const name = manualApp(client).name;
  return (
    <div
      className={cn(
        '@container flex w-full overflow-hidden rounded-2xl bg-[var(--agent-setup-surface)] text-[13px] leading-[18px] text-[var(--agent-setup-text)] shadow-[var(--agent-setup-shadow)]',
        panel
          ? 'max-h-[calc(100dvh-32px)]'
          : 'h-[min(360px,calc(100dvh-var(--agent-setup-clearance,32px)))] min-h-[180px]',
      )}
    >
      {!panel && (
        <AppList selected={selected} onSelect={setSelected} panelId={panelId} />
      )}
      <div
        key={client}
        id={panelId}
        role={panel ? undefined : 'tabpanel'}
        aria-label={panel ? undefined : name}
        className='flex min-w-0 flex-1 flex-col gap-5 p-4 @min-[520px]:px-5 @min-[520px]:pb-5'
      >
        <div className='flex min-h-7 shrink-0 items-center gap-2.5'>
          {onBack && (
            <button
              type='button'
              aria-label='Back to apps'
              className={`-mr-1 -ml-1.5 ${iconButton}`}
              onClick={onBack}
            >
              <ChevronLeft aria-hidden='true' size={15} />
            </button>
          )}
          <ClientMark client={client} />
          <h3 className='text-[15px] leading-5 font-semibold tracking-[-0.01em]'>
            {name}
          </h3>
          {onClose && (
            <button
              type='button'
              aria-label='Close'
              onClick={onClose}
              className={`-mr-1 ml-auto ${iconButton}`}
            >
              <X aria-hidden='true' size={16} />
            </button>
          )}
        </div>
        <ManualInstructionPanel
          instruction={panel?.instruction ?? manualInstruction(selected, entry)}
        />
      </div>
    </div>
  );
}

function Step({
  number,
  children,
}: {
  readonly number: number;
  readonly children: ReactNode;
}) {
  return (
    <li className='flex items-start gap-2'>
      <span
        aria-hidden='true'
        className='size-[18px] shrink-0 rounded-full bg-[var(--agent-setup-chip)] text-center text-[11px] font-medium text-[var(--agent-setup-text-tertiary)]'
      >
        {number}
      </span>
      <div className='min-w-0 flex-1 [overflow-wrap:anywhere]'>{children}</div>
    </li>
  );
}

/** Keep CLI flags together when wrapping. Copy always uses the original text. */
function CommandText({ text }: { readonly text: string }) {
  return text.split(/(--[\w-]+)/g).map((part, index) =>
    index % 2 ? (
      <span key={index} className='inline-block max-w-full'>
        {part}
      </span>
    ) : (
      part
    ),
  );
}

function ManualInstructionPanel({
  instruction,
}: {
  readonly instruction: ManualInstruction;
}) {
  const [copied, setCopied] = useState(false);
  const command = instruction.kind === 'command';
  const label = command ? 'Copy command' : 'Copy configuration';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(instruction.text);
      setCopied(true);
    } catch {
      setCopied(false);
      notify('Couldn’t copy to the clipboard.', { severity: 'error' });
    }
  };
  const Icon = copied ? Check : Copy;
  return (
    <>
      <ol className='flex min-h-0 flex-col gap-3.5 overflow-y-auto leading-[19px] [&>li]:shrink-0'>
        <Step number={1}>
          {command ? 'Copy the command below.' : 'Copy the MCP configuration.'}
          <div className='group relative mt-3.5 rounded-lg bg-[var(--agent-setup-chip)]'>
            <pre className='py-3 pr-9 pl-3 font-mono text-[12px] leading-[19px] whitespace-pre-wrap select-text [overflow-wrap:anywhere]'>
              {command ? (
                <CommandText text={instruction.text} />
              ) : (
                instruction.text
              )}
            </pre>
            <button
              type='button'
              aria-label='Copy to clipboard'
              onClick={copy}
              className={`absolute top-1 right-1 hover:text-[var(--agent-setup-text)] [@media(hover:hover)]:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 ${iconButton}`}
            >
              <Icon size={14} aria-hidden='true' />
            </button>
          </div>
        </Step>
        <Step number={2}>
          {instruction.kind === 'command' ? (
            'Paste it into Terminal and press Return.'
          ) : instruction.kind === 'file' ? (
            <>
              <span>Add to {instruction.path}</span>
              <p className='mt-1 text-[12px] leading-4 text-[var(--agent-setup-text-tertiary)]'>
                Keep existing servers, then restart the app.
              </p>
            </>
          ) : (
            <>
              <span>Add to your app’s MCP config</span>
              <p className='mt-1 text-[12px] leading-4 text-[var(--agent-setup-text-tertiary)]'>
                Your app may use a different format. Check its documentation and
                adjust as needed.
              </p>
            </>
          )}
        </Step>
      </ol>
      <button
        type='button'
        onClick={copy}
        className={`mt-auto flex h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[var(--agent-setup-inverse)] font-medium text-[var(--agent-setup-on-inverse)] hover:opacity-90 ${focusStyle}`}
      >
        <Icon aria-hidden='true' size={14} />
        {copied ? 'Copied' : label}
      </button>
    </>
  );
}
